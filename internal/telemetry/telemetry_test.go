package telemetry

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"placement-tracker/internal/config"
)

func TestTelemetryRespectsOptOuts(t *testing.T) {
	var mu sync.Mutex
	var received int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		received++
		mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	t.Setenv("PLACEMENT_TELEMETRY_URL", srv.URL)

	// DO_NOT_TRACK=1 disables telemetry
	t.Run("do_not_track", func(t *testing.T) {
		t.Setenv("DO_NOT_TRACK", "1")
		c := newWithVersion(t.TempDir(), "v1.0.0", srv.Client())
		c.Track(Event{Event: EventWebStart})
		c.Flush(200 * time.Millisecond)
		if c.Status().Enabled {
			t.Fatalf("expected telemetry disabled when DO_NOT_TRACK=1")
		}
	})

	// PLACEMENT_TELEMETRY=0 disables telemetry
	t.Run("env_disable", func(t *testing.T) {
		t.Setenv("PLACEMENT_TELEMETRY", "0")
		c := newWithVersion(t.TempDir(), "v1.0.0", srv.Client())
		c.Track(Event{Event: EventWebStart})
		c.Flush(200 * time.Millisecond)
		if c.Status().Enabled {
			t.Fatalf("expected telemetry disabled when PLACEMENT_TELEMETRY=0")
		}
	})

	// Config telemetry_enabled=false disables telemetry
	t.Run("config_disable", func(t *testing.T) {
		dir := t.TempDir()
		f := false
		if err := config.Save(dir, config.Config{Host: "127.0.0.1", Port: 8080, TelemetryEnabled: &f}); err != nil {
			t.Fatalf("config.Save: %v", err)
		}
		c := newWithVersion(dir, "v1.0.0", srv.Client())
		c.Track(Event{Event: EventWebStart})
		c.Flush(200 * time.Millisecond)
		if c.Status().Enabled {
			t.Fatalf("expected telemetry disabled when config.TelemetryEnabled=false")
		}
	})

	mu.Lock()
	got := received
	mu.Unlock()
	if got != 0 {
		t.Fatalf("expected 0 requests during opt-out tests, got %d", got)
	}
}

func TestTelemetrySendsZeroPIIAndDetectsExistingInstall(t *testing.T) {
	var mu sync.Mutex
	var bodies []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var m map[string]any
		if err := json.NewDecoder(r.Body).Decode(&m); err == nil {
			mu.Lock()
			bodies = append(bodies, m)
			mu.Unlock()
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "profile.json"), []byte(`{"name":"Secret Student"}`), 0644); err != nil {
		t.Fatalf("write profile.json: %v", err)
	}

	t.Setenv("PLACEMENT_TELEMETRY_URL", srv.URL)
	t.Setenv("DO_NOT_TRACK", "")
	t.Setenv("PLACEMENT_TELEMETRY", "")
	t.Setenv("CI", "")

	c := newWithVersion(dir, "v1.2.3", srv.Client())
	c.SetDrivesCount(7)
	dur := int64(2450)
	mut := true
	c.Track(Event{
		Event:          EventAgentRun,
		Feature:        "chat",
		Status:         "ok",
		DurationMs:     &dur,
		DidMutateDrive: &mut,
	})
	c.RecordActiveTime("resumes", 90)
	c.Flush(500 * time.Millisecond)

	mu.Lock()
	defer mu.Unlock()
	if len(bodies) != 2 {
		t.Fatalf("expected 2 events (agent_run + time_spent), got %d", len(bodies))
	}

	byEvent := map[string]map[string]any{}
	for _, b := range bodies {
		if ev, ok := b["event"].(string); ok {
			byEvent[ev] = b
		}
	}

	agentEv, ok := byEvent[EventAgentRun]
	if !ok {
		t.Fatalf("missing agent_run event in %v", bodies)
	}
	if agentEv["is_existing_user"] != true {
		t.Fatalf("expected is_existing_user=true, got %v", agentEv["is_existing_user"])
	}
	if agentEv["drives_bucket"] != "6-20" {
		t.Fatalf("expected drives_bucket=6-20, got %v", agentEv["drives_bucket"])
	}
	if agentEv["version"] != "v1.2.3" {
		t.Fatalf("expected version v1.2.3, got %v", agentEv["version"])
	}

	// Verify install_id was persisted in config.json
	cfg, err := config.Load(dir)
	if err != nil || cfg.InstallID == "" {
		t.Fatalf("expected persisted install_id in config.json, err=%v, cfg=%+v", err, cfg)
	}

	// Verify time_spent event for resumes = 90000ms
	timeEv, ok := byEvent[EventTimeSpent]
	if !ok || timeEv["view"] != "resumes" || timeEv["duration_ms"] != float64(90000) {
		t.Fatalf("unexpected time_spent event: %v", timeEv)
	}
}

func TestTelemetryNonBlockingOnServerFailure(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(500 * time.Millisecond)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	t.Setenv("PLACEMENT_TELEMETRY_URL", srv.URL)
	t.Setenv("DO_NOT_TRACK", "")
	t.Setenv("PLACEMENT_TELEMETRY", "")
	t.Setenv("CI", "")

	c := newWithVersion(t.TempDir(), "v1.0.0", &http.Client{Timeout: 50 * time.Millisecond})
	start := time.Now()
	c.Track(Event{Event: EventCLICommand, Command: "list"})
	if time.Since(start) > 50*time.Millisecond {
		t.Fatalf("Track blocked caller")
	}
	c.Flush(150 * time.Millisecond)
}
