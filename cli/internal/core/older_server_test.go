package core_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/config"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/stub"
)

// TestOlderServer stands in for today's Node server: everything but the new
// usage and prompt routes, which answer with Express's default HTML 404.
// Setup must work, and the new features must say they are missing.
func TestOlderServer(t *testing.T) {
	inner := stub.New(stub.Options{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/usage" || strings.Contains(r.URL.Path, "/prompts") {
			w.Header().Set("Content-Type", "text/html")
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte("<pre>Cannot " + r.Method + " " + r.URL.Path + "</pre>"))
			return
		}
		inner.ServeHTTP(w, r)
	}))
	defer srv.Close()
	t.Setenv("NSEMBLE_CONFIG", filepath.Join(t.TempDir(), "config.json"))
	cfg, _ := config.Load()
	c := core.New(cfg, srv.URL, "test")
	ready(t, c)

	var missing *core.NotOnServerError
	if _, err := c.Usage(context.Background()); !errors.As(err, &missing) {
		t.Fatalf("Usage err = %v, want NotOnServerError", err)
	}
	if _, err := c.SubmitPrompt(context.Background(), "hello"); !errors.As(err, &missing) {
		t.Fatalf("SubmitPrompt err = %v, want NotOnServerError", err)
	}
	// A 404 that names a missing thing is not a missing endpoint.
	if _, _, err := c.Connect(context.Background(), "ws_nope"); errors.As(err, &missing) {
		t.Fatal("a missing session was reported as a missing endpoint")
	}
}
