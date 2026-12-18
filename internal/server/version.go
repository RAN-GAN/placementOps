package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"placement-tracker/internal/telemetry"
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

// VersionUpdateResult describes the outcome of a dashboard-triggered self-update.
type VersionUpdateResult struct {
	OK             bool   `json:"ok"`
	Installed      bool   `json:"installed"`
	Restarting     bool   `json:"restarting"`
	CurrentVersion string `json:"current_version"`
	LatestVersion  string `json:"latest_version,omitempty"`
	Skipped        string `json:"skipped,omitempty"`
}

func (s *Server) handleVersionUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !isLocalRequest(r) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}

	s.versionMu.Lock()
	if s.updatingVersion {
		s.versionMu.Unlock()
		http.Error(w, "an update is already in progress", http.StatusConflict)
		return
	}
	s.updatingVersion = true
	checkerCfg := s.versionCheckerCfg
	runner := s.updateRunner
	s.versionMu.Unlock()

	defer func() {
		s.versionMu.Lock()
		s.updatingVersion = false
		s.versionMu.Unlock()
	}()

	cur := updater.Version
	if cur == "" {
		cur = "dev"
	}

	updateCtx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
	defer cancel()

	var (
		res *updater.ApplyResult
		err error
	)
	if runner != nil {
		res, err = runner(updateCtx)
	} else {
		auCfg := updater.AutoUpdateConfig{
			CurrentVersion:  cur,
			RequireChecksum: true,
		}
		if checkerCfg != nil {
			auCfg.Owner = checkerCfg.Owner
			auCfg.Repo = checkerCfg.Repo
			auCfg.APIBaseURL = checkerCfg.APIBaseURL
			auCfg.HTTPClient = checkerCfg.HTTPClient
			auCfg.IncludePrerelease = checkerCfg.IncludePrerelease
			auCfg.AllowDev = checkerCfg.AllowDev
		}
		res, err = updater.NewAutoUpdater(auCfg).CheckAndInstall(updateCtx)
	}
	if err != nil {
		if errors.Is(err, updater.ErrNotWritable) {
			http.Error(w, fmt.Sprintf("cannot update automatically (%v) — run \"placementOps self-update\" or download from GitHub Releases", err), http.StatusForbidden)
			return
		}
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	if res == nil || !res.Installed {
		if res != nil && res.Check != nil && res.Check.IsDevBuild {
			http.Error(w, "cannot self-update a dev build", http.StatusBadRequest)
			return
		}
		s.versionMu.Lock()
		s.versionCache = nil
		s.versionMu.Unlock()

		out := VersionUpdateResult{
			OK:             true,
			Installed:      false,
			Restarting:     false,
			CurrentVersion: cur,
		}
		if res != nil {
			out.Skipped = res.Skipped
			if res.Check != nil {
				out.CurrentVersion = res.Check.CurrentVersion
				out.LatestVersion = res.Check.LatestVersion
			}
		}
		writeJSON(w, http.StatusOK, out)
		return
	}

	if s.telemetry != nil {
		s.telemetry.Track(telemetry.Event{Event: telemetry.EventSelfUpdate, Status: "ok"})
	}

	s.versionMu.Lock()
	s.versionCache = nil
	s.versionMu.Unlock()

	s.mu.Lock()
	hook := s.updateRestartHook
	s.mu.Unlock()

	out := VersionUpdateResult{
		OK:             true,
		Installed:      true,
		Restarting:     hook != nil,
		CurrentVersion: cur,
	}
	if res.Check != nil {
		out.CurrentVersion = res.Check.CurrentVersion
		out.LatestVersion = res.Check.LatestVersion
	}

	writeJSON(w, http.StatusOK, out)
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}

	if hook != nil {
		checkRes := res.Check
		go func() {
			time.Sleep(150 * time.Millisecond)
			hook(checkRes)
		}()
	}
}
