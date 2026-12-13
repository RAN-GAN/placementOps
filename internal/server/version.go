package server

import (
	"context"
	"net/http"
	"time"

	"placement-tracker/internal/updater"
)

const versionCacheTTL = 15 * time.Minute

// VersionStatus describes the running PlacementOps binary version and whether
// a newer GitHub release is available.
type VersionStatus struct {
	CurrentVersion  string `json:"current_version"`
	LatestVersion   string `json:"latest_version,omitempty"`
	UpdateAvailable bool   `json:"update_available"`
	IsDev           bool   `json:"is_dev"`
	ReleaseURL      string `json:"release_url,omitempty"`
	PublishedAt     string `json:"published_at,omitempty"`
	CheckedAt       string `json:"checked_at"`
	Error           string `json:"error,omitempty"`
}

func (s *Server) handleVersion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	refresh := r.URL.Query().Get("refresh") == "1" || r.URL.Query().Get("refresh") == "true"

	s.versionMu.Lock()
	cached := s.versionCache
	fresh := cached != nil && time.Since(s.versionCheckedAt) < versionCacheTTL
	s.versionMu.Unlock()

	if !refresh && fresh {
		writeJSON(w, http.StatusOK, cached)
		return
	}

	cur := updater.Version
	if cur == "" {
		cur = "dev"
	}

	cfg := updater.CheckerConfig{}
	if s.versionCheckerCfg != nil {
		cfg = *s.versionCheckerCfg
	}
	checker := updater.NewChecker(cfg)

	checkCtx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	res, err := checker.Check(checkCtx, cur)
	now := time.Now().UTC().Format(time.RFC3339)

	status := &VersionStatus{
		CurrentVersion: cur,
		IsDev:          updater.IsDevVersion(cur),
		CheckedAt:      now,
	}
	if err != nil {
		status.Error = err.Error()
	} else if res != nil {
		status.CurrentVersion = res.CurrentVersion
		status.LatestVersion = res.LatestVersion
		status.UpdateAvailable = res.UpdateAvailable
		status.IsDev = res.IsDevBuild
		if res.Release != nil {
			status.ReleaseURL = res.Release.HTMLURL
			if !res.Release.PublishedAt.IsZero() {
				status.PublishedAt = res.Release.PublishedAt.UTC().Format(time.RFC3339)
			}
		}
	}

	s.versionMu.Lock()
	s.versionCache = status
	s.versionCheckedAt = time.Now()
	s.versionMu.Unlock()

	writeJSON(w, http.StatusOK, status)
}
