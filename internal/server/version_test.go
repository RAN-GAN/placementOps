package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"placement-tracker/internal/updater"
)

func TestHandleVersionStatusAndCache(t *testing.T) {
	var hits atomic.Int32
	latestTag := "v1.2.0"

	ghSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name": latestTag,
			"html_url": "https://github.com/RAN-GAN/placementOps/releases/tag/" + latestTag,
		})
	}))
	defer ghSrv.Close()

	origVer := updater.Version
	t.Cleanup(func() { updater.Version = origVer })

	srv, _ := newTestServer(t)
	srv.versionCheckerCfg = &updater.CheckerConfig{
		Owner:      "RAN-GAN",
		Repo:       "placementOps",
		APIBaseURL: ghSrv.URL,
		OS:         "linux",
		Arch:       "amd64",
	}

	// 1. Released version behind latest -> update_available = true.
	updater.Version = "v1.0.0"
	req := httptest.NewRequest(http.MethodGet, "/api/version", nil)
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var v1 VersionStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &v1); err != nil {
		t.Fatalf("decode version status: %v", err)
	}
	if v1.CurrentVersion != "v1.0.0" || v1.LatestVersion != "v1.2.0" || !v1.UpdateAvailable || v1.IsDev {
		t.Fatalf("unexpected outdated version response: %+v", v1)
	}
	if hits.Load() != 1 {
		t.Fatalf("expected 1 GitHub API call, got %d", hits.Load())
	}

	// 2. Subsequent call hits 15m cache without another GitHub call.
	recCached := httptest.NewRecorder()
	srv.Handler().ServeHTTP(recCached, httptest.NewRequest(http.MethodGet, "/api/version", nil))
	if hits.Load() != 1 {
		t.Fatalf("expected cached response without new GitHub hit, got %d hits", hits.Load())
	}

	// 3. Up-to-date released version with ?refresh=1 bypasses cache.
	updater.Version = "v1.2.0"
	recRefresh := httptest.NewRecorder()
	srv.Handler().ServeHTTP(recRefresh, httptest.NewRequest(http.MethodGet, "/api/version?refresh=1", nil))
	var v2 VersionStatus
	_ = json.Unmarshal(recRefresh.Body.Bytes(), &v2)
	if v2.UpdateAvailable || v2.CurrentVersion != "v1.2.0" || v2.LatestVersion != "v1.2.0" {
		t.Fatalf("expected up-to-date response, got %+v", v2)
	}
	if hits.Load() != 2 {
		t.Fatalf("expected refresh=1 to hit GitHub API again, got %d", hits.Load())
	}

	// 4. Dev build marks is_dev=true cleanly.
	updater.Version = "dev"
	recDev := httptest.NewRecorder()
	srv.Handler().ServeHTTP(recDev, httptest.NewRequest(http.MethodGet, "/api/version?refresh=1", nil))
	var vDev VersionStatus
	_ = json.Unmarshal(recDev.Body.Bytes(), &vDev)
	if !vDev.IsDev || vDev.UpdateAvailable || vDev.LatestVersion != "v1.2.0" {
		t.Fatalf("unexpected dev version response: %+v", vDev)
	}
}

func TestHandleVersionUpdateSecurityAndSuccess(t *testing.T) {
	srv, _ := newTestServer(t)

	// GET is rejected.
	req := httptest.NewRequest(http.MethodGet, "/api/version/update", nil)
	req.RemoteAddr = "127.0.0.1:4321"
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET /api/version/update = %d, want 405", rec.Code)
	}

	// Non-loopback is rejected.
	req = httptest.NewRequest(http.MethodPost, "/api/version/update", nil)
	req.RemoteAddr = "192.0.2.10:4321"
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("non-loopback POST /api/version/update = %d, want 403", rec.Code)
	}

	// Foreign origin is rejected.
	req = httptest.NewRequest(http.MethodPost, "/api/version/update", nil)
	req.RemoteAddr = "127.0.0.1:4321"
	req.Header.Set("Origin", "https://evil.example")
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("foreign-origin POST /api/version/update = %d, want 403", rec.Code)
	}

	// Non-writable executable returns 403.
	srv.updateRunner = func(ctx context.Context) (*updater.ApplyResult, error) {
		return nil, fmt.Errorf("%w: read-only", updater.ErrNotWritable)
	}
	req = httptest.NewRequest(http.MethodPost, "/api/version/update", nil)
	req.RemoteAddr = "127.0.0.1:4321"
	req.Header.Set("Origin", "http://placement.localhost")
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("non-writable POST /api/version/update = %d, want 403", rec.Code)
	}

	// Successful update invalidates cache and invokes restart hook.
	srv.versionCache = &VersionStatus{CurrentVersion: "v1.0.0", LatestVersion: "v1.2.0", UpdateAvailable: true}
	srv.versionCheckedAt = time.Now()
	hookCalled := make(chan string, 1)
	srv.SetUpdateInstalledHook(func(res *updater.CheckResult) {
		hookCalled <- res.LatestVersion
	})
	srv.updateRunner = func(ctx context.Context) (*updater.ApplyResult, error) {
		return &updater.ApplyResult{
			Installed: true,
			Check: &updater.CheckResult{
				CurrentVersion:  "v1.0.0",
				LatestVersion:   "v1.2.0",
				UpdateAvailable: true,
			},
		}, nil
	}
	req = httptest.NewRequest(http.MethodPost, "/api/version/update", nil)
	req.RemoteAddr = "127.0.0.1:4321"
	req.Header.Set("Origin", "http://placement.localhost")
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/version/update = %d, body=%s", rec.Code, rec.Body.String())
	}
	var res VersionUpdateResult
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatalf("decode update result: %v", err)
	}
	if !res.OK || !res.Installed || !res.Restarting || res.LatestVersion != "v1.2.0" {
		t.Fatalf("unexpected update result: %+v", res)
	}
	if srv.versionCache != nil {
		t.Fatal("expected versionCache to be cleared after update")
	}
	select {
	case latest := <-hookCalled:
		if latest != "v1.2.0" {
			t.Fatalf("hook got latest=%q, want v1.2.0", latest)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("update restart hook was not called")
	}
}

func TestHandleVersionUpdateRejectsConcurrentRun(t *testing.T) {
	srv, _ := newTestServer(t)
	started := make(chan struct{})
	release := make(chan struct{})
	srv.updateRunner = func(ctx context.Context) (*updater.ApplyResult, error) {
		close(started)
		<-release
		return &updater.ApplyResult{Installed: false, Check: &updater.CheckResult{CurrentVersion: "v1.0.0"}}, nil
	}

	done1 := make(chan int, 1)
	go func() {
		req := httptest.NewRequest(http.MethodPost, "/api/version/update", nil)
		req.RemoteAddr = "127.0.0.1:4321"
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)
		done1 <- rec.Code
	}()

	<-started
	req2 := httptest.NewRequest(http.MethodPost, "/api/version/update", nil)
	req2.RemoteAddr = "127.0.0.1:4321"
	rec2 := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusConflict {
		t.Fatalf("concurrent POST /api/version/update = %d, want 409", rec2.Code)
	}

	close(release)
	if code := <-done1; code != http.StatusOK {
		t.Fatalf("first POST /api/version/update = %d, want 200", code)
	}
}
