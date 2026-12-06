import { type Op, pascal, camel, HEADER } from "./model";

const GO_KEYWORDS = new Set(["type", "range", "func", "map", "go", "var", "package", "import"]);
const goVar = (n: string) => (GO_KEYWORDS.has(camel(n)) ? `${camel(n)}Value` : camel(n));

function method(op: Op): string {
  const fields = op.body ?? op.query;
  const kind = op.body ? "body" : "query";
  const params = [
    "ctx context.Context",
    ...op.pathParams.map((p) => `${goVar(p)} string`),
    ...(fields.length ? [`${kind} Params`] : []),
  ];
  const path =
    `"${op.pathParams.reduce((s, p) => s.replace(`{${p}}`, `"+enc(${goVar(p)})+"`), op.path)}"`.replace(
      /\+""$/,
      "",
    );
  const doc = [
    `// ${pascal(op.id)}: ${op.summary}.`,
    ...(fields.length ? ["//"] : []),
    ...fields.map(
      (f) =>
        `//\t${kind} ${f.name}${f.required ? " (required)" : ""}${f.description ? `: ${f.description}` : ""}${f.enum ? ` One of: ${f.enum.join(", ")}.` : ""}`,
    ),
  ].join("\n");
  return `${doc}
func (c *Client) ${pascal(op.id)}(${params.join(", ")}) (any, error) {
	return c.do(ctx, "${op.method}", ${path}, ${fields.length && kind === "query" ? "query" : "nil"}, ${fields.length && kind === "body" ? "body" : "nil"})
}
`;
}

export function go(ops: Op[]): string {
  return `// ${HEADER}

// Package bablefy is a client for the Bablefy API, authenticated with an organization API key.
package bablefy

import (
	"bytes"
	"container/list"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Version of this client.
const Version = "0.1.0"

// DefaultURL is the hosted service; set WithBaseURL or BABLEFY_URL for your own deployment.
const DefaultURL = "https://bablefy.aliraza432.workers.dev"

// Params are query parameters or a JSON request body. Unset (nil) values are omitted.
type Params map[string]any

// Error is returned when the API answers with an error status. Status is 0 when the server could not be reached.
type Error struct {
	Status  int
	Message string
	Details any
}

func (e *Error) Error() string {
	if e.Status == 0 {
		return e.Message
	}
	return fmt.Sprintf("%d: %s", e.Status, e.Message)
}

// Client talks to the API. It is safe for concurrent use.
//
// Reads are cached the way HTTP says (RFC 9111): the server's ETag is sent back as If-None-Match and a 304 reuses the
// stored body, a response is used without asking while its Cache-Control max-age lasts, and any write clears the
// cache. WithoutCache turns it off; ClearCache empties it.
type Client struct {
	apiKey     string
	baseURL    string
	httpClient *http.Client
	maxRetries int

	cacheOff  bool
	cacheSize int
	now       func() time.Time
	mu        sync.Mutex
	order     *list.List               // most recently used first; elements hold *cacheItem
	items     map[string]*list.Element // by request URL
}

// cacheItem is a stored response. The body stays bytes so callers never share (and change) one decoded value.
type cacheItem struct {
	key      string
	etag     string
	body     []byte
	storedAt time.Time
	maxAge   time.Duration
}

var maxAgePattern = regexp.MustCompile("(?i)(?:^|[\\\\s,])max-age=(\\\\d+)")

// Option configures a Client.
type Option func(*Client)

// WithBaseURL points the client at your own deployment.
func WithBaseURL(u string) Option { return func(c *Client) { c.baseURL = strings.TrimRight(u, "/") } }

// WithHTTPClient replaces the HTTP client (timeouts, proxies, tests).
func WithHTTPClient(h *http.Client) Option { return func(c *Client) { c.httpClient = h } }

// WithMaxRetries sets how often rate-limited and failed safe requests are retried (default 3).
func WithMaxRetries(n int) Option { return func(c *Client) { c.maxRetries = n } }

// WithoutCache turns response caching off.
func WithoutCache() Option { return func(c *Client) { c.cacheOff = true } }

// WithCacheSize sets how many responses are kept (default 256).
func WithCacheSize(n int) Option { return func(c *Client) { c.cacheSize = n } }

// WithClock replaces the clock used for freshness (tests).
func WithClock(now func() time.Time) Option { return func(c *Client) { c.now = now } }

// New creates a client. An empty apiKey falls back to BABLEFY_API_KEY.
func New(apiKey string, opts ...Option) (*Client, error) {
	if apiKey == "" {
		apiKey = os.Getenv("BABLEFY_API_KEY")
	}
	if apiKey == "" {
		return nil, errors.New("bablefy: pass an API key or set BABLEFY_API_KEY")
	}
	base := os.Getenv("BABLEFY_URL")
	c := &Client{apiKey: apiKey, baseURL: strings.TrimRight(base, "/"), httpClient: &http.Client{Timeout: 30 * time.Second}, maxRetries: 3,
		cacheSize: 256, now: time.Now, order: list.New(), items: map[string]*list.Element{}}
	for _, o := range opts {
		o(c)
	}
	mode := os.Getenv("BABLEFY_DEPLOYMENT_MODE")
	if mode != "" && mode != "hosted" && mode != "self-hosted" {
		return nil, errors.New("bablefy: BABLEFY_DEPLOYMENT_MODE must be hosted or self-hosted")
	}
	if mode == "self-hosted" && c.baseURL == "" {
		return nil, errors.New("bablefy: self-hosted mode requires an explicit destination URL")
	}
	if c.baseURL == "" && mode != "hosted" {
		return nil, errors.New("bablefy: select hosted mode explicitly or provide an explicit destination URL")
	}
	if c.baseURL == "" {
		c.baseURL = DefaultURL
	}
	destination, err := url.Parse(c.baseURL)
	if err != nil || destination.Hostname() == "" || destination.User != nil || destination.RawQuery != "" || destination.Fragment != "" || !(destination.Scheme == "https" || (destination.Scheme == "http" && (destination.Hostname() == "localhost" || destination.Hostname() == "127.0.0.1" || destination.Hostname() == "::1"))) {
		return nil, errors.New("bablefy: destination must be HTTPS without credentials, query or fragment (HTTP is allowed for localhost)")
	}
	if c.httpClient == nil {
		return nil, errors.New("bablefy: HTTP client must not be nil")
	}
	// Never forward API credentials through redirects, even with a caller-provided client.
	clientCopy := *c.httpClient
	clientCopy.CheckRedirect = func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }
	c.httpClient = &clientCopy
	if c.cacheSize <= 0 {
		c.cacheOff = true
	}
	return c, nil
}

// ClearCache forgets every stored response.
func (c *Client) ClearCache() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.order.Init()
	c.items = map[string]*list.Element{}
}

func (c *Client) cacheGet(key string) *cacheItem {
	if c.cacheOff {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.items[key]
	if !ok {
		return nil
	}
	c.order.MoveToFront(el)
	item := *el.Value.(*cacheItem)
	return &item
}

func (c *Client) cacheStore(key, etag string, body []byte, cacheControl string) {
	if c.cacheOff || etag == "" || strings.Contains(strings.ToLower(cacheControl), "no-store") {
		return
	}
	var maxAge time.Duration
	if m := maxAgePattern.FindStringSubmatch(cacheControl); m != nil {
		if n, err := strconv.Atoi(m[1]); err == nil {
			maxAge = time.Duration(n) * time.Second
		}
	}
	item := &cacheItem{key: key, etag: etag, body: append([]byte(nil), body...), storedAt: c.now(), maxAge: maxAge}
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.items[key]; ok {
		c.order.Remove(el)
	}
	c.items[key] = c.order.PushFront(item)
	for c.order.Len() > c.cacheSize {
		oldest := c.order.Back()
		c.order.Remove(oldest)
		delete(c.items, oldest.Value.(*cacheItem).key)
	}
}

func decode(raw []byte, status int) (any, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, nil
	}
	var out any
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, &Error{Status: status, Message: "the API returned invalid JSON"}
	}
	return out, nil
}

func enc(s string) string { return strings.ReplaceAll(url.PathEscape(s), "/", "%2F") }

// EachKey calls fn for every key of a project, following the cursor until the last page.
func (c *Client) EachKey(ctx context.Context, projectID string, query Params, fn func(key map[string]any) error) error {
	q := Params{}
	for k, v := range query {
		q[k] = v
	}
	for {
		res, err := c.ListKeys(ctx, projectID, q)
		if err != nil {
			return err
		}
		page, _ := res.(map[string]any)
		keys, _ := page["keys"].([]any)
		for _, k := range keys {
			if m, ok := k.(map[string]any); ok {
				if err := fn(m); err != nil {
					return err
				}
			}
		}
		next, _ := page["next_cursor"].(string)
		if next == "" {
			return nil
		}
		q["cursor"] = next
	}
}

func (c *Client) do(ctx context.Context, method, path string, query, body Params) (any, error) {
	u := c.baseURL + "/api/public/v1" + path
	if len(query) > 0 {
		v := url.Values{}
		for k, val := range query {
			if val == nil {
				continue
			}
			switch t := val.(type) {
			case bool:
				v.Set(k, strconv.FormatBool(t))
			default:
				v.Set(k, fmt.Sprint(t))
			}
		}
		if len(v) > 0 {
			u += "?" + v.Encode()
		}
	}
	var payload []byte
	if body != nil {
		clean := Params{}
		for k, val := range body {
			if val != nil {
				clean[k] = val
			}
		}
		b, err := json.Marshal(clean)
		if err != nil {
			return nil, err
		}
		payload = b
	}
	var cached *cacheItem
	if method == http.MethodGet {
		cached = c.cacheGet(u)
		if cached != nil && cached.maxAge > 0 && c.now().Sub(cached.storedAt) < cached.maxAge {
			return decode(cached.body, http.StatusOK)
		}
	}
	for attempt := 0; ; attempt++ {
		var rd io.Reader
		if payload != nil {
			rd = bytes.NewReader(payload)
		}
		req, err := http.NewRequestWithContext(ctx, method, u, rd)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+c.apiKey)
		req.Header.Set("Accept", "application/json")
		req.Header.Set("User-Agent", "bablefy-go/"+Version)
		if payload != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		if cached != nil {
			req.Header.Set("If-None-Match", cached.etag)
		}
		res, err := c.httpClient.Do(req)
		if err != nil {
			if ctx.Err() == nil && method == http.MethodGet && attempt < c.maxRetries {
				if !sleep(ctx, "", attempt) {
					return nil, ctx.Err()
				}
				continue
			}
			return nil, &Error{Message: "could not reach " + c.baseURL + ": " + err.Error()}
		}
		raw, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode == http.StatusNotModified && cached != nil {
			// Unchanged: keep the stored body and start its freshness over (RFC 9111: a 304 without Cache-Control
			// keeps the lifetime the stored response had).
			refreshed := res.Header.Get("Cache-Control")
			if refreshed == "" {
				refreshed = fmt.Sprintf("max-age=%d", int(cached.maxAge/time.Second))
			}
			c.cacheStore(u, cached.etag, cached.body, refreshed)
			return decode(cached.body, http.StatusOK)
		}
		if res.StatusCode < 400 {
			if method == http.MethodGet {
				c.cacheStore(u, res.Header.Get("ETag"), raw, res.Header.Get("Cache-Control"))
			} else {
				c.ClearCache() // a write may change anything we have stored
			}
			return decode(raw, res.StatusCode)
		}
		retriable := res.StatusCode == 429 || (res.StatusCode >= 500 && (method == http.MethodGet || method == http.MethodPut || method == http.MethodDelete))
		if retriable && attempt < c.maxRetries {
			if !sleep(ctx, res.Header.Get("Retry-After"), attempt) {
				return nil, ctx.Err()
			}
			continue
		}
		var payloadErr struct {
			Error   string \`json:"error"\`
			Details any    \`json:"details"\`
		}
		_ = json.Unmarshal(raw, &payloadErr)
		if payloadErr.Error == "" {
			payloadErr.Error = http.StatusText(res.StatusCode)
		}
		return nil, &Error{Status: res.StatusCode, Message: payloadErr.Error, Details: payloadErr.Details}
	}
}

func sleep(ctx context.Context, retryAfter string, attempt int) bool {
	d := time.Duration(min(0.5*float64(int(1)<<attempt), 8.0) * float64(time.Second))
	if s, err := strconv.ParseFloat(retryAfter, 64); err == nil && s >= 0 {
		d = time.Duration(min(s, 30.0) * float64(time.Second))
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

// Operations ---------------------------------------------------------------------------------------------------------

${ops.map(method).join("\n")}`;
}
