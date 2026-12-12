package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"placement-tracker/internal/db"
	"placement-tracker/internal/telemetry"
)

func TestServerTelemetryEndpointsAndDriveHooks(t *testing.T) {
	var mu sync.Mutex
	var events []map[string]any
	ingestSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var m map[string]any
		if err := json.NewDecoder(r.Body).Decode(&m); err == nil {
			mu.Lock()
			events = append(events, m)
			mu.Unlock()
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer ingestSrv.Close()

	dir := t.TempDir()
	database, err := db.Open(filepath.Join(dir, "placements.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer database.Close()

	t.Setenv("PLACEMENT_TELEMETRY_URL", ingestSrv.URL)
	t.Setenv("PLACEMENT_TELEMETRY_DEBUG", "1")
	t.Setenv("DO_NOT_TRACK", "")
	t.Setenv("PLACEMENT_TELEMETRY", "")

	repo := db.NewRepository(database, dir)
	srv := NewServer(repo, filepath.Join(dir, "profile.json"), "127.0.0.1", 0)
	tel := telemetry.New(dir)
	srv.SetTelemetry(tel)
	handler := srv.Handler()

	// 1. Create placement -> drive_created
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/placements", bytes.NewBufferString(`{"company_name":"Acme","role":"SWE","eligibility_verdict":"ELIGIBLE","match_score":90}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /api/placements status = %d, body=%s", rec.Code, rec.Body.String())
	}

	// 2. Ping active time -> time_spent
	pingRec := httptest.NewRecorder()
	pingReq := httptest.NewRequest(http.MethodPost, "/api/telemetry/ping", bytes.NewBufferString(`{"view":"pipeline","active_seconds":30}`))
	handler.ServeHTTP(pingRec, pingReq)
	if pingRec.Code != http.StatusNoContent {
		t.Fatalf("POST /api/telemetry/ping status = %d", pingRec.Code)
	}

	// 3. Disable telemetry via API
	prefRec := httptest.NewRecorder()
	prefReq := httptest.NewRequest(http.MethodPut, "/api/telemetry", bytes.NewBufferString(`{"enabled":false,"notice_seen":true}`))
	handler.ServeHTTP(prefRec, prefReq)
	if prefRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/telemetry status = %d, body=%s", prefRec.Code, prefRec.Body.String())
	}
	var snap telemetry.StatusSnapshot
	if err := json.Unmarshal(prefRec.Body.Bytes(), &snap); err != nil {
		t.Fatalf("unmarshal snapshot: %v", err)
	}
	if snap.Enabled || snap.ConfigEnabled || !snap.NoticeSeen {
		t.Fatalf("unexpected snapshot after disable: %+v", snap)
	}

	// Re-enable temporarily just to flush the queued active time? Notice Flush checks enabled,
	// so verify the earlier drive_created was sent.
	tel.Flush(300 * time.Millisecond)

	mu.Lock()
	defer mu.Unlock()
	if len(events) == 0 || events[0]["event"] != telemetry.EventDriveCreated {
		t.Fatalf("expected drive_created event, got %+v", events)
	}
}
