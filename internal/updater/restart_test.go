package updater

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sync/atomic"
	"testing"
	"time"
)

func TestAutoUpdaterEndToEndAndChecksumSafety(t *testing.T) {
	assetName := fmt.Sprintf("placement-%s-%s", runtime.GOOS, runtime.GOARCH)
	if runtime.GOOS == "windows" {
		assetName += ".exe"
	}

	newBinary := []byte("updated-placement-binary-v2.0.0")
	sum := sha256.Sum256(newBinary)
	goodSHA := hex.EncodeToString(sum[:])

	var serveBadChecksum atomic.Bool
	var srvURL string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/test/repo/releases/latest":
			_ = json.NewEncoder(w).Encode(ReleaseInfo{
				TagName: "v2.0.0",
				Assets: []ReleaseAsset{
					{Name: assetName, BrowserDownloadURL: srvURL + "/download/" + assetName, Size: int64(len(newBinary))},
					{Name: "checksums.txt", BrowserDownloadURL: srvURL + "/download/checksums.txt", Size: 128},
				},
			})
		case "/download/" + assetName:
			_, _ = w.Write(newBinary)
		case "/download/checksums.txt":
			digest := goodSHA
			if serveBadChecksum.Load() {
				digest = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
			}
			_, _ = fmt.Fprintf(w, "%s  %s\n", digest, assetName)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	srvURL = srv.URL

	appDir := t.TempDir()
	targetBin := filepath.Join(appDir, "placement")
	if err := os.WriteFile(targetBin, []byte("original-v1.0.0"), 0755); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	userDB := filepath.Join(appDir, "placements.db")
	if err := os.WriteFile(userDB, []byte("precious-user-data"), 0644); err != nil {
		t.Fatalf("WriteFile user db: %v", err)
	}

	// 1. Corrupted checksum must abort BEFORE replacing the binary.
	serveBadChecksum.Store(true)
	au := NewAutoUpdater(AutoUpdateConfig{
		CurrentVersion:  "v1.0.0",
		Owner:           "test",
		Repo:            "repo",
		APIBaseURL:      srv.URL,
		RequireChecksum: true,
		TargetPath:      targetBin,
	})
	if _, err := au.CheckAndInstall(context.Background()); !errors.Is(err, ErrChecksumMismatch) {
		t.Fatalf("expected ErrChecksumMismatch, got %v", err)
	}
	gotBin, _ := os.ReadFile(targetBin)
	if string(gotBin) != "original-v1.0.0" {
		t.Fatalf("binary must remain untouched on checksum failure, got %q", gotBin)
	}

	// 2. Valid checksum updates the binary and triggers callback in RunLoop without affecting user data.
	serveBadChecksum.Store(false)
	notified := make(chan *CheckResult, 1)
	auGood := NewAutoUpdater(AutoUpdateConfig{
		CurrentVersion:  "v1.0.0",
		Owner:           "test",
		Repo:            "repo",
		APIBaseURL:      srv.URL,
		RequireChecksum: true,
		TargetPath:      targetBin,
		InitialDelay:    0,
		CheckInterval:   50 * time.Millisecond,
		OnUpdateInstalled: func(res *CheckResult) {
			notified <- res
		},
	})

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	go auGood.RunLoop(ctx)

	select {
	case res := <-notified:
		if res.LatestVersion != "v2.0.0" {
			t.Fatalf("expected v2.0.0, got %s", res.LatestVersion)
		}
	case <-ctx.Done():
		t.Fatalf("timed out waiting for auto-update callback")
	}

	gotBin, _ = os.ReadFile(targetBin)
	if string(gotBin) != string(newBinary) {
		t.Fatalf("expected updated binary, got %q", gotBin)
	}
	gotDB, _ := os.ReadFile(userDB)
	if string(gotDB) != "precious-user-data" {
		t.Fatalf("user data was modified: %q", gotDB)
	}
}

func TestRelaunchDryRunCallsBeforeRestart(t *testing.T) {
	called := false
	err := Relaunch(RestartOptions{
		ExecutablePath: "/tmp/placement",
		Args:           []string{"web"},
		DryRun:         true,
		BeforeRestart: func() error {
			called = true
			return nil
		},
	})
	if err != nil {
		t.Fatalf("Relaunch DryRun failed: %v", err)
	}
	if !called {
		t.Fatalf("expected BeforeRestart hook to run")
	}
}
