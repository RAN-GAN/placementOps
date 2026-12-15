package lifecycle

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"placement-tracker/internal/config"
)

func serveFakeDashboard(t *testing.T) (string, *atomic.Bool) {
	t.Helper()
	var down atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/health":
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": !down.Load()})
		case "/api/quit":
			down.Store(true)
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)

	_, portStr, err := net.SplitHostPort(srv.Listener.Addr().String())
	if err != nil {
		t.Fatalf("parse port: %v", err)
	}
	var port int
	for _, ch := range portStr {
		port = port*10 + int(ch-'0')
	}
	dir := t.TempDir()
	if err := config.Save(dir, config.Config{Host: "127.0.0.1", Port: port}); err != nil {
		t.Fatalf("save config: %v", err)
	}
	return dir, &down
}

func TestQuitStopsServerViaEndpoint(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	dir, down := serveFakeDashboard(t)
	if !IsRunning(dir) {
		t.Fatal("expected fake dashboard to be running")
	}
	if err := Quit(dir); err != nil {
		t.Fatalf("Quit: %v", err)
	}
	if !down.Load() {
		t.Fatal("expected /api/quit to be called")
	}
	if IsRunning(dir) {
		t.Fatal("expected dashboard to be stopped")
	}
}

func TestPauseWritesMarkerAndResumeClearsIt(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	dir, _ := serveFakeDashboard(t)
	if err := Pause(dir); err != nil {
		t.Fatalf("Pause: %v", err)
	}
	if !IsPaused(dir) {
		t.Fatal("expected paused marker after Pause")
	}
	if _, err := os.Stat(PausedMarkerPath(dir)); err != nil {
		t.Fatalf("marker missing: %v", err)
	}
	if err := EnableAutostart(dir); err != nil {
		t.Fatalf("EnableAutostart: %v", err)
	}
	if err := os.Remove(filepath.Join(dir, PausedMarker)); err != nil {
		t.Fatalf("remove marker: %v", err)
	}
	if IsPaused(dir) {
		t.Fatal("expected paused marker to be cleared")
	}
}

func TestPIDWriteAndRemove(t *testing.T) {
	dir := t.TempDir()
	if err := WritePID(dir); err != nil {
		t.Fatalf("WritePID: %v", err)
	}
	if got := readPID(dir); got != os.Getpid() {
		t.Fatalf("readPID = %d, want %d", got, os.Getpid())
	}
	RemovePID(dir)
	if _, err := os.Stat(PIDPath(dir)); !os.IsNotExist(err) {
		t.Fatalf("PID file still exists: %v", err)
	}
}
