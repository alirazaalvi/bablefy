package bablefy

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

type reply struct {
	status  int
	body    any
	headers map[string]string
}
type seen struct {
	method, uri, auth, agent, contentType, body string
}

// fake is a throwaway API: it records requests and replays queued responses.
type fake struct {
	mu        sync.Mutex
	requests  []seen
	matches   []string // If-None-Match of each request
	responses []reply
	srv       *httptest.Server
}

func newFake(t *testing.T) *fake {
	f := &fake{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		f.matches = append(f.matches, r.Header.Get("If-None-Match"))
		f.requests = append(f.requests, seen{r.Method, r.RequestURI, r.Header.Get("Authorization"), r.Header.Get("User-Agent"), r.Header.Get("Content-Type"), string(b)})
		rep := reply{status: 200, body: map[string]any{}}
		if len(f.responses) > 0 {
			rep, f.responses = f.responses[0], f.responses[1:]
		}
		f.mu.Unlock()
		for k, v := range rep.headers {
			w.Header().Set(k, v)
		}
		w.WriteHeader(rep.status)
		_ = json.NewEncoder(w).Encode(rep.body)
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fake) client(t *testing.T, opts ...Option) *Client {
	c, err := New("lk_test", append([]Option{WithBaseURL(f.srv.URL), WithMaxRetries(2)}, opts...)...)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestRequiresAKey(t *testing.T) {
	t.Setenv("BABLEFY_API_KEY", "")
	if _, err := New(""); err == nil {
		t.Fatal("expected an error")
	}
}

func TestSendsTheKeyAndEncodesPathAndQuery(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{{200, map[string]any{"keys": []any{}}, nil}}
	if _, err := f.client(t).ListKeys(context.Background(), "a/b c", Params{"environment": "staging", "limit": 5, "skip": nil}); err != nil {
		t.Fatal(err)
	}
	r := f.requests[0]
	if r.method != "GET" || r.uri != "/api/public/v1/projects/a%2Fb%20c/keys?environment=staging&limit=5" {
		t.Fatalf("unexpected request %+v", r)
	}
	if r.auth != "Bearer lk_test" || !strings.HasPrefix(r.agent, "bablefy-go/") {
		t.Fatalf("unexpected headers %+v", r)
	}
}

func TestLowercasesBooleans(t *testing.T) {
	f := newFake(t)
	_, _ = f.client(t).ExportFile(context.Background(), "p1", Params{"locale": "es", "all": true})
	if f.requests[0].uri != "/api/public/v1/projects/p1/export?all=true&locale=es" {
		t.Fatalf("unexpected uri %s", f.requests[0].uri)
	}
}

func TestSendsAJSONBodyWithoutNils(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{{201, map[string]any{"id": "k1"}, nil}}
	out, err := f.client(t).ImportFile(context.Background(), "p1", Params{"locale": "es", "format": "json", "filename": "es.json", "text": "{}", "strategy": nil})
	if err != nil {
		t.Fatal(err)
	}
	if out.(map[string]any)["id"] != "k1" {
		t.Fatalf("unexpected result %v", out)
	}
	r := f.requests[0]
	var body map[string]any
	_ = json.Unmarshal([]byte(r.body), &body)
	if r.method != "POST" || r.contentType != "application/json" || len(body) != 4 || body["locale"] != "es" {
		t.Fatalf("unexpected request %+v", r)
	}
}

func TestErrorsCarryStatusMessageAndDetails(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{{400, map[string]any{"error": "Invalid request", "details": []string{"locale: required"}}, nil}}
	_, err := f.client(t).PreTranslate(context.Background(), "p1", Params{})
	e, ok := err.(*Error)
	if !ok || e.Status != 400 || e.Message != "Invalid request" || e.Details == nil || len(f.requests) != 1 {
		t.Fatalf("unexpected error %v", err)
	}
}

func TestRetriesRateLimitsAndServerErrorsOnSafeCalls(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{{429, map[string]any{"error": "slow"}, map[string]string{"Retry-After": "0"}}, {503, map[string]any{"error": "x"}, nil}, {200, map[string]any{"projects": []any{}}, nil}}
	if _, err := f.client(t).ListProjects(context.Background(), nil); err != nil || len(f.requests) != 3 {
		t.Fatalf("err=%v requests=%d", err, len(f.requests))
	}
}

func TestDoesNotRetryAFailedPost(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{{500, map[string]any{"error": "boom"}, nil}, {200, map[string]any{"id": "x"}, nil}}
	if _, err := f.client(t).CreateKey(context.Background(), "p1", Params{"name": "a", "source_text": "A"}); err == nil || len(f.requests) != 1 {
		t.Fatalf("err=%v requests=%d", err, len(f.requests))
	}
}

func TestEachKeyFollowsTheCursor(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{
		{200, map[string]any{"keys": []any{map[string]any{"name": "a"}, map[string]any{"name": "b"}}, "next_cursor": "c1"}, nil},
		{200, map[string]any{"keys": []any{map[string]any{"name": "c"}}, "next_cursor": nil}, nil},
	}
	var names []string
	err := f.client(t).EachKey(context.Background(), "p1", Params{"limit": 2}, func(k map[string]any) error {
		names = append(names, k["name"].(string))
		return nil
	})
	if err != nil || strings.Join(names, "") != "abc" || !strings.Contains(f.requests[1].uri, "cursor=c1") {
		t.Fatalf("err=%v names=%v", err, names)
	}
}

func TestUnreachableServerIsAnError(t *testing.T) {
	c, _ := New("k", WithBaseURL("http://127.0.0.1:1"), WithMaxRetries(0))
	_, err := c.ListProjects(context.Background(), nil)
	if e, ok := err.(*Error); !ok || e.Status != 0 {
		t.Fatalf("unexpected error %v", err)
	}
}

// Reads are cached the way HTTP says: validators, freshness, and invalidation by writes. ----------------------------

type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

func cacheClient(t *testing.T, f *fake, clk *clock, opts ...Option) *Client {
	return f.client(t, append([]Option{WithMaxRetries(0), WithClock(clk.now)}, opts...)...)
}

func get(t *testing.T, c *Client) map[string]any {
	t.Helper()
	out, err := c.ListProjects(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	return out.(map[string]any)
}

func TestRevalidatesWithIfNoneMatchAndReusesTheBodyOn304(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{
		{200, map[string]any{"projects": []any{map[string]any{"id": "a"}}}, map[string]string{"ETag": `"v1"`}},
		{304, nil, map[string]string{"ETag": `"v1"`}},
	}
	c := cacheClient(t, f, &clock{time.Unix(1000, 0)})
	first, second := get(t, c), get(t, c)
	if !reflect.DeepEqual(first, second) || first["projects"].([]any)[0].(map[string]any)["id"] != "a" {
		t.Fatalf("unexpected results %v %v", first, second)
	}
	if f.matches[0] != "" || f.matches[1] != `"v1"` {
		t.Fatalf("unexpected validators %v", f.matches)
	}
}

func TestAChangedResourceReplacesTheStoredCopy(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{
		{200, map[string]any{"n": 1}, map[string]string{"ETag": `"v1"`}},
		{200, map[string]any{"n": 2}, map[string]string{"ETag": `"v2"`}},
		{304, nil, nil},
	}
	c := cacheClient(t, f, &clock{time.Unix(1000, 0)})
	for _, want := range []float64{1, 2, 2} {
		if got := get(t, c)["n"]; got != want {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
	if f.matches[2] != `"v2"` {
		t.Fatalf("unexpected validators %v", f.matches)
	}
}

func TestAFreshResponseIsUsedWithoutARequest(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{
		{200, map[string]any{"n": 1}, map[string]string{"ETag": `"v1"`, "Cache-Control": "private, max-age=60"}},
		{304, nil, nil},
	}
	clk := &clock{time.Unix(1000, 0)}
	c := cacheClient(t, f, clk)
	get(t, c)
	clk.t = clk.t.Add(30 * time.Second)
	if get(t, c)["n"] != float64(1) || len(f.requests) != 1 {
		t.Fatalf("expected the stored copy, saw %d requests", len(f.requests))
	}
	clk.t = clk.t.Add(40 * time.Second) // stale: a conditional request, whose 304 makes it fresh again
	if get(t, c)["n"] != float64(1) || len(f.requests) != 2 || f.matches[1] != `"v1"` {
		t.Fatalf("expected a conditional request, saw %d (%v)", len(f.requests), f.matches)
	}
	clk.t = clk.t.Add(10 * time.Second)
	get(t, c)
	if len(f.requests) != 2 {
		t.Fatalf("expected the renewed copy, saw %d requests", len(f.requests))
	}
}

func TestAWriteClearsEverythingStored(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{
		{200, map[string]any{"n": 1}, map[string]string{"ETag": `"v1"`}},
		{201, map[string]any{"id": "k"}, nil},
		{200, map[string]any{"n": 2}, map[string]string{"ETag": `"v2"`}},
	}
	c := cacheClient(t, f, &clock{time.Unix(1000, 0)})
	get(t, c)
	if _, err := c.CreateKey(context.Background(), "p1", Params{"name": "a.b"}); err != nil {
		t.Fatal(err)
	}
	if get(t, c)["n"] != float64(2) || f.matches[2] != "" {
		t.Fatalf("expected a plain request after the write, validators %v", f.matches)
	}
}

func TestResponsesWithoutAValidatorOrWithNoStoreAreNotKept(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{
		{200, map[string]any{"n": 1}, nil},
		{200, map[string]any{"n": 2}, map[string]string{"ETag": `"v"`, "Cache-Control": "no-store"}},
		{200, map[string]any{"n": 3}, nil},
	}
	c := cacheClient(t, f, &clock{time.Unix(1000, 0)})
	get(t, c)
	get(t, c)
	get(t, c)
	if !reflect.DeepEqual(f.matches, []string{"", "", ""}) {
		t.Fatalf("unexpected validators %v", f.matches)
	}
}

func TestCallersCannotChangeWhatIsStored(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{{200, map[string]any{"items": []any{1}}, map[string]string{"ETag": `"v1"`}}, {304, nil, nil}}
	c := cacheClient(t, f, &clock{time.Unix(1000, 0)})
	first := get(t, c)
	first["items"] = append(first["items"].([]any), 99)
	if n := len(get(t, c)["items"].([]any)); n != 1 {
		t.Fatalf("the stored copy was changed: %d items", n)
	}
}

func TestURLsAreCachedSeparatelyAndTheCacheIsBounded(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{
		{200, map[string]any{"p": "a"}, map[string]string{"ETag": `"a"`}},
		{200, map[string]any{"p": "b"}, map[string]string{"ETag": `"b"`}},
		{200, map[string]any{"p": "a"}, map[string]string{"ETag": `"a"`}},
	}
	c := cacheClient(t, f, &clock{time.Unix(1000, 0)}, WithCacheSize(1))
	for _, id := range []string{"a", "b", "a"} { // "b" evicts "a"
		if _, err := c.GetProject(context.Background(), id); err != nil {
			t.Fatal(err)
		}
	}
	if !reflect.DeepEqual(f.matches, []string{"", "", ""}) {
		t.Fatalf("unexpected validators %v", f.matches)
	}
}

func TestCanBeTurnedOffAndCleared(t *testing.T) {
	f := newFake(t)
	f.responses = []reply{
		{200, map[string]any{"n": 1}, map[string]string{"ETag": `"v1"`}},
		{200, map[string]any{"n": 1}, map[string]string{"ETag": `"v1"`}},
	}
	off := cacheClient(t, f, &clock{time.Unix(1000, 0)}, WithoutCache())
	get(t, off)
	get(t, off)
	if f.matches[1] != "" {
		t.Fatalf("a client without a cache sent a validator: %v", f.matches)
	}
	f.responses = []reply{
		{200, map[string]any{"n": 1}, map[string]string{"ETag": `"v1"`}},
		{200, map[string]any{"n": 1}, map[string]string{"ETag": `"v1"`}},
	}
	c := cacheClient(t, f, &clock{time.Unix(1000, 0)})
	get(t, c)
	c.ClearCache()
	get(t, c)
	if f.matches[3] != "" {
		t.Fatalf("a cleared cache sent a validator: %v", f.matches)
	}
}
