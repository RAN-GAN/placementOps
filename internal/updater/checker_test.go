package updater

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCheckerLatestAndAssetMatching(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/repos/test/app/releases/latest" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(ReleaseInfo{
			TagName: "v1.4.0",
			Name:    "Release v1.4.0",
			Assets: []ReleaseAsset{
				{Name: "placement-linux-amd64", BrowserDownloadURL: "https://example.com/linux-amd64", Size: 1024},
				{Name: "placement-darwin-arm64", BrowserDownloadURL: "https://example.com/darwin-arm64", Size: 1024},
				{Name: "placement-windows-amd64.exe", BrowserDownloadURL: "https://example.com/win.exe", Size: 1024},
				{Name: "checksums.txt", BrowserDownloadURL: "https://example.com/checksums.txt", Size: 128},
			},
		})
	}))
	defer srv.Close()

	checker := NewChecker(CheckerConfig{
		Owner:      "test",
		Repo:       "app",
		APIBaseURL: srv.URL,
		OS:         "darwin",
		Arch:       "arm64",
	})

	res, err := checker.Check(context.Background(), "v1.3.0")
	if err != nil {
		t.Fatalf("Check failed: %v", err)
	}
	if !res.UpdateAvailable {
		t.Fatalf("expected update available")
	}
	if res.Asset == nil || res.Asset.Name != "placement-darwin-arm64" {
		t.Fatalf("unexpected matched asset: %+v", res.Asset)
	}
	if res.ChecksumAsset == nil || res.ChecksumAsset.Name != "checksums.txt" {
		t.Fatalf("unexpected checksum asset: %+v", res.ChecksumAsset)
	}

	// Up to date
	resSame, err := checker.Check(context.Background(), "v1.4.0")
	if err != nil {
		t.Fatalf("Check same version failed: %v", err)
	}
	if resSame.UpdateAvailable {
		t.Fatalf("expected no update when already on latest")
	}

	// Dev build does not trigger update unless AllowDev=true
	resDev, err := checker.Check(context.Background(), "dev")
	if err != nil {
		t.Fatalf("Check dev failed: %v", err)
	}
	if !resDev.IsDevBuild || resDev.UpdateAvailable {
		t.Fatalf("expected dev build to skip update, got %+v", resDev)
	}
}

func TestCheckerPrereleaseAndNoReleases(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/test/empty/releases/latest":
			http.NotFound(w, r)
		case "/repos/test/pre/releases":
			_ = json.NewEncoder(w).Encode([]ReleaseInfo{
				{TagName: "v1.0.0", Assets: []ReleaseAsset{{Name: "placement-linux-amd64"}}},
				{TagName: "v1.1.0-rc.2", Prerelease: true, Assets: []ReleaseAsset{{Name: "placement-linux-amd64"}}},
				{TagName: "v9.9.9", Draft: true, Assets: []ReleaseAsset{{Name: "placement-linux-amd64"}}},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	emptyChecker := NewChecker(CheckerConfig{
		Owner:      "test",
		Repo:       "empty",
		APIBaseURL: srv.URL,
	})
	_, err := emptyChecker.Check(context.Background(), "v1.0.0")
	if !errors.Is(err, ErrNoReleases) {
		t.Fatalf("expected ErrNoReleases, got %v", err)
	}

	preChecker := NewChecker(CheckerConfig{
		Owner:             "test",
		Repo:              "pre",
		APIBaseURL:        srv.URL,
		IncludePrerelease: true,
		OS:                "linux",
		Arch:              "amd64",
	})
	res, err := preChecker.Check(context.Background(), "v1.0.0")
	if err != nil {
		t.Fatalf("Check prerelease failed: %v", err)
	}
	if res.LatestVersion != "v1.1.0-rc.2" || !res.UpdateAvailable {
		t.Fatalf("expected v1.1.0-rc.2 to be selected over draft v9.9.9, got %+v", res)
	}
}

func TestCheckerPrefersPlacementOpsOverLegacyPlacement(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(ReleaseInfo{
			TagName: "v2.0.0",
			Assets: []ReleaseAsset{
				{Name: "placement-windows-amd64.exe", Size: 1024},
				{Name: "placementOps-windows-amd64.exe", Size: 1024},
				{Name: "checksums.txt", Size: 128},
			},
		})
	}))
	defer srv.Close()

	checker := NewChecker(CheckerConfig{
		Owner:      "test",
		Repo:       "app",
		APIBaseURL: srv.URL,
		OS:         "windows",
		Arch:       "amd64",
	})
	res, err := checker.Check(context.Background(), "v1.9.0")
	if err != nil {
		t.Fatalf("Check failed: %v", err)
	}
	if res.Asset == nil || res.Asset.Name != "placementOps-windows-amd64.exe" {
		t.Fatalf("expected placementOps-windows-amd64.exe, got %+v", res.Asset)
	}
}
