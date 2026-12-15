package server

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHandleQuitRequiresPostAndLoopbackAndCallsHook(t *testing.T) {
	srv, _ := newTestServer(t)
	calls := make(chan bool, 1)
	srv.SetQuitHook(func(pause bool) { calls <- pause })

	// GET is rejected.
	req := httptest.NewRequest(http.MethodGet, "/api/quit", nil)
	req.RemoteAddr = "127.0.0.1:4321"
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET /api/quit = %d, want 405", rec.Code)
	}

	// Remote clients are rejected.
	req = httptest.NewRequest(http.MethodPost, "/api/quit", bytes.NewBufferString(`{"pause":true}`))
	req.RemoteAddr = "192.0.2.10:4321"
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("non-loopback POST /api/quit = %d, want 403", rec.Code)
	}

	// Foreign browser origins are rejected.
	req = httptest.NewRequest(http.MethodPost, "/api/quit", bytes.NewBufferString(`{"pause":true}`))
	req.RemoteAddr = "127.0.0.1:4321"
	req.Header.Set("Origin", "https://evil.example")
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("foreign-origin POST /api/quit = %d, want 403", rec.Code)
	}

	// Local dashboard request succeeds and forwards the pause flag.
	req = httptest.NewRequest(http.MethodPost, "/api/quit", bytes.NewBufferString(`{"pause":true}`))
	req.RemoteAddr = "127.0.0.1:4321"
	req.Header.Set("Origin", "http://placement.localhost")
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/quit = %d, body=%s", rec.Code, rec.Body.String())
	}
	select {
	case pause := <-calls:
		if !pause {
			t.Fatal("expected pause=true to reach quit hook")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("quit hook was not called")
	}
}

func TestHandleQuitRejectsMalformedJSON(t *testing.T) {
	srv, _ := newTestServer(t)
	srv.SetQuitHook(func(bool) {})
	req := httptest.NewRequest(http.MethodPost, "/api/quit", bytes.NewBufferString(`{bad`))
	req.RemoteAddr = "127.0.0.1:4321"
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("malformed POST /api/quit = %d, want 400", rec.Code)
	}
}
