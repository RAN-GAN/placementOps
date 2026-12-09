package updater

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestDownloaderSuccessAndCleanup(t *testing.T) {
	payload := []byte("fake-binary-payload-1234567890")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ok":
			_, _ = w.Write(payload)
		case "/err":
			http.Error(w, "boom", http.StatusInternalServerError)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	tmpDir := t.TempDir()
	var lastDownloaded int64
	dl := NewDownloader(DownloadConfig{
		Progress: func(downloaded, total int64) {
			lastDownloaded = downloaded
		},
	})

	path, err := dl.DownloadAsset(context.Background(), srv.URL+"/ok", tmpDir, int64(len(payload)))
	if err != nil {
		t.Fatalf("DownloadAsset failed: %v", err)
	}
	defer os.Remove(path)

	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile failed: %v", err)
	}
	if string(got) != string(payload) {
		t.Fatalf("downloaded payload mismatch: got %q", got)
	}
	if lastDownloaded != int64(len(payload)) {
		t.Fatalf("expected progress=%d, got %d", len(payload), lastDownloaded)
	}

	// Size mismatch must fail and leave no staging temp files behind.
	if _, err := dl.DownloadAsset(context.Background(), srv.URL+"/ok", tmpDir, 999); err == nil {
		t.Fatalf("expected size mismatch error")
	}
	if _, err := dl.DownloadAsset(context.Background(), srv.URL+"/err", tmpDir, 0); err == nil {
		t.Fatalf("expected HTTP 500 error")
	}
	// Remove the valid file and confirm tmpDir is completely clean.
	_ = os.Remove(path)
	entries, _ := os.ReadDir(tmpDir)
	if len(entries) != 0 {
		t.Fatalf("expected temp files cleaned up, found %d entries in %s", len(entries), filepath.Base(tmpDir))
	}
}

func TestDownloaderRejectsInsecureRemoteHTTP(t *testing.T) {
	dl := NewDownloader(DownloadConfig{})
	if _, err := dl.DownloadAsset(context.Background(), "http://example.com/bin", t.TempDir(), 0); err == nil {
		t.Fatalf("expected non-loopback http URL to be rejected")
	}
}
