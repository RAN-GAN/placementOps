package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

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
