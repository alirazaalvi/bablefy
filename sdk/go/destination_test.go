package bablefy

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSelfHostedRequiresExplicitDestination(t *testing.T) {
	t.Setenv("BABLEFY_DEPLOYMENT_MODE", "self-hosted")
	t.Setenv("BABLEFY_URL", "")
	_, err := New("lk_test")
	if err == nil || !strings.Contains(err.Error(), "explicit destination") {
		t.Fatalf("expected explicit destination error, got %v", err)
	}
}

func TestHostedDefaultRequiresExplicitProfile(t *testing.T) {
	t.Setenv("BABLEFY_DEPLOYMENT_MODE", "")
	t.Setenv("BABLEFY_URL", "")
	if _, err := New("lk_test"); err == nil || !strings.Contains(err.Error(), "explicit destination") {
		t.Fatalf("expected explicit destination error, got %v", err)
	}
	t.Setenv("BABLEFY_DEPLOYMENT_MODE", "hosted")
	if _, err := New("lk_test"); err != nil {
		t.Fatal(err)
	}
}

func TestRejectsUnsafeDestinations(t *testing.T) {
	for _, destination := range []string{"http://remote.example", "https://user:secret@example.com"} {
		_, err := New("lk_test", WithBaseURL(destination))
		if err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatalf("expected safe rejection for destination, got %v", err)
		}
	}
}

func TestRedirectDoesNotLeakCredentials(t *testing.T) {
	received := make(chan string, 1)
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received <- r.Header.Get("Authorization")
		w.Write([]byte(`{}`))
	}))
	defer target.Close()
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL, http.StatusFound)
	}))
	defer source.Close()
	custom := &http.Client{CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return nil }}
	for _, opts := range [][]Option{{}, {WithHTTPClient(custom)}} {
		opts = append(opts, WithBaseURL(source.URL), WithMaxRetries(0))
		client, err := New("lk_test", opts...)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = client.ListProjects(context.Background(), nil)
		select {
		case auth := <-received:
			if auth != "" {
				t.Fatalf("credentials leaked to redirected destination")
			}
		default:
		}
	}
	if custom.CheckRedirect(nil, nil) != nil {
		t.Fatal("custom HTTP client was mutated")
	}
}
