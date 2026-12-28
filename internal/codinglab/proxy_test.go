package codinglab

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
)

func TestParsePreviewHost(t *testing.T) {
	svc, short, ok := ParsePreviewHost("app-abc12345.localhost:8080")
	if !ok || svc != "app" || short != "abc12345" {
		t.Fatalf("unexpected parse: svc=%q short=%q ok=%v", svc, short, ok)
	}
	svc, short, ok = ParsePreviewHost("my-api-deadbeef.localhost")
	if !ok || svc != "my-api" || short != "deadbeef" {
		t.Fatalf("unexpected hyphen parse: svc=%q short=%q ok=%v", svc, short, ok)
	}
	for _, bad := range []string{
		"placement.localhost:8080",
		"127.0.0.1:8080",
		"evil.example",
		"no-dash",
		"app-.localhost",
		"-abc.localhost",
		"a.b-c.localhost",
	} {
		if _, _, ok := ParsePreviewHost(bad); ok {
			t.Fatalf("expected %q to be rejected", bad)
		}
	}
}

func TestPreviewProxyHTTPAndWebSocket(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/ws" {
			conn, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			defer conn.Close()
			mt, msg, err := conn.ReadMessage()
			if err == nil {
				_ = conn.WriteMessage(mt, append([]byte("echo:"), msg...))
			}
			return
		}
		if r.Method == http.MethodPost {
			b, _ := io.ReadAll(r.Body)
			_, _ = w.Write([]byte("POST:" + string(b)))
			return
		}
		_, _ = w.Write([]byte("GET:" + r.URL.Path))
	}))
	defer upstream.Close()

	u, _ := url.Parse(upstream.URL)
	port, _ := strconv.Atoi(u.Port())

	proxy := NewPreviewProxy(func(service, shortSession string) (int, bool) {
		if service == "app" && shortSession == "sess1" {
			return port, true
		}
		return 0, false
	})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if proxy.ServeIfPreview(w, r) {
			return
		}
		w.WriteHeader(http.StatusTeapot)
	}))
	defer srv.Close()

	// HTTP GET
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/hello", nil)
	req.Host = "app-sess1.localhost:8080"
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != 200 || string(body) != "GET:/hello" {
		t.Fatalf("unexpected GET response: %d %q", resp.StatusCode, string(body))
	}

	// Verify iframe-blocking headers are stripped.
	if stripped := stripFrameAncestors("default-src 'self'; frame-ancestors 'self'; script-src 'self'"); stripped != "default-src 'self'; script-src 'self'" {
		t.Fatalf("unexpected CSP after stripFrameAncestors: %q", stripped)
	}

	// HTTP POST
	reqPost, _ := http.NewRequest(http.MethodPost, srv.URL+"/api", strings.NewReader("payload"))
	reqPost.Host = "app-sess1.localhost:8080"
	respPost, err := http.DefaultClient.Do(reqPost)
	if err != nil {
		t.Fatal(err)
	}
	bodyPost, _ := io.ReadAll(respPost.Body)
	_ = respPost.Body.Close()
	if respPost.StatusCode != 200 || string(bodyPost) != "POST:payload" {
		t.Fatalf("unexpected POST response: %d %q", respPost.StatusCode, string(bodyPost))
	}

	// Unknown session -> 404
	req404, _ := http.NewRequest(http.MethodGet, srv.URL+"/", nil)
	req404.Host = "app-unknown.localhost:8080"
	resp404, err := http.DefaultClient.Do(req404)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp404.Body.Close()
	if resp404.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", resp404.StatusCode)
	}

	// WebSocket echo
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws"
	hdr := http.Header{"Host": []string{"app-sess1.localhost:8080"}}
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, hdr)
	if err != nil {
		t.Fatalf("ws dial failed: %v", err)
	}
	defer conn.Close()
	if err := conn.WriteMessage(websocket.TextMessage, []byte("ping")); err != nil {
		t.Fatal(err)
	}
	_, msg, err := conn.ReadMessage()
	if err != nil || string(msg) != "echo:ping" {
		t.Fatalf("unexpected ws message: %q err=%v", string(msg), err)
	}
}

func TestPreviewProxyAutoRetryHTMLOn502(t *testing.T) {
	proxy := NewPreviewProxy(func(service, shortSession string) (int, bool) {
		return 1, true // unreachable port
	})
	req := httptest.NewRequest(http.MethodGet, "http://app-dead1.localhost:8080/", nil)
	req.Host = "app-dead1.localhost:8080"
	req.Header.Set("Accept", "text/html")
	rec := httptest.NewRecorder()
	if !proxy.ServeIfPreview(rec, req) {
		t.Fatal("expected preview host handled")
	}
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("expected 502, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), `http-equiv="refresh"`) {
		t.Fatalf("expected auto-refresh HTML on 502, got: %s", rec.Body.String())
	}
}
