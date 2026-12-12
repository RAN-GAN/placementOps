package server

import (
	"encoding/json"
	"io"
	"net/http"

	"placement-tracker/internal/telemetry"
)

func (s *Server) telemetryStatusSnapshot() telemetry.StatusSnapshot {
	if s.telemetry != nil {
		return s.telemetry.Status()
	}
	return telemetry.StatusSnapshot{
		Enabled:    false,
		Reason:     "uninitialized",
		Configured: telemetry.DefaultEndpoint != "",
	}
}

func (s *Server) handleTelemetrySettings(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, s.telemetryStatusSnapshot())

	case http.MethodPut, http.MethodPatch, http.MethodPost:
		var req struct {
			Enabled    *bool `json:"enabled"`
			NoticeSeen *bool `json:"notice_seen"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		if s.telemetry == nil {
			writeJSON(w, http.StatusOK, s.telemetryStatusSnapshot())
			return
		}
		snap, err := s.telemetry.SetPreferences(req.Enabled, req.NoticeSeen)
		if err != nil {
			http.Error(w, "failed to save telemetry preferences: "+err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, snap)

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleTelemetryPing(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		View          string `json:"view"`
		ActiveSeconds int    `json:"active_seconds"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 2048)).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if s.telemetry != nil && req.ActiveSeconds > 0 {
		s.telemetry.RecordActiveTime(req.View, req.ActiveSeconds)
	}
	w.WriteHeader(http.StatusNoContent)
}
