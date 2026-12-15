package config

import (
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestLoadSaveAndFormatURL(t *testing.T) {
	dir := t.TempDir()

	cfg, err := Load(dir)
	if err != nil {
		t.Fatalf("Load missing config: %v", err)
	}
	if cfg.Port != 0 {
		t.Fatalf("expected empty config, got %+v", cfg)
	}

	want := Config{Host: "127.0.0.1", Port: 80, URL: "http://placement.localhost"}
	if err := Save(dir, want); err != nil {
		t.Fatalf("Save: %v", err)
	}

	got, err := Load(dir)
	if err != nil {
		t.Fatalf("Load saved config: %v", err)
	}
	if got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}

	if u := FormatURL(80); u != "http://placement.localhost" {
		t.Fatalf("FormatURL(80) = %q", u)
	}
	if u := FormatURL(8080); u != "http://placement.localhost:8080" {
		t.Fatalf("FormatURL(8080) = %q", u)
	}
}

func TestResolveAndListenFallsBackWhenPortBusy(t *testing.T) {
	dir := t.TempDir()

	// Occupy an ephemeral port and save it as preferred in config.json.
	busyLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("Listen: %v", err)
	}
	defer busyLn.Close()
	busyPort := busyLn.Addr().(*net.TCPAddr).Port

	// Pick a guaranteed-free fallback port by listening & closing an ephemeral port.
	freeProbe, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("Listen freeProbe: %v", err)
	}
	freePort := freeProbe.Addr().(*net.TCPAddr).Port
	_ = freeProbe.Close()

	if err := Save(dir, Config{Host: "127.0.0.1", Port: busyPort, URL: FormatURL(busyPort)}); err != nil {
		t.Fatalf("Save: %v", err)
	}

	ln, cfg, err := resolveAndListenWithCandidates(dir, "127.0.0.1", 0, []int{busyPort, freePort})
	if err != nil {
		t.Fatalf("resolveAndListenWithCandidates failed: %v", err)
	}
	defer ln.Close()

	if cfg.Port != freePort {
		t.Fatalf("expected fallback to free port %d, got %d", freePort, cfg.Port)
	}
	if _, err := os.Stat(filepath.Join(dir, "config.json")); err != nil {
		t.Fatalf("expected config.json to exist: %v", err)
	}
}

func TestResolveAndListenPrefersPrimaryPortWhenAvailable(t *testing.T) {
	dir := t.TempDir()

	p1, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("Listen p1: %v", err)
	}
	primaryPort := p1.Addr().(*net.TCPAddr).Port
	_ = p1.Close()

	p2, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("Listen p2: %v", err)
	}
	fallbackPort := p2.Addr().(*net.TCPAddr).Port
	_ = p2.Close()

	enabled := false
	if err := Save(dir, Config{
		Host:                "127.0.0.1",
		Port:                fallbackPort,
		URL:                 FormatURL(fallbackPort),
		InstallID:           "550e8400-e29b-41d4-a716-446655440000",
		TelemetryEnabled:    &enabled,
		TelemetryEndpoint:   "https://custom-telemetry.example/v1/event",
		TelemetryNoticeSeen: true,
	}); err != nil {
		t.Fatalf("Save: %v", err)
	}

	ln, cfg, err := resolveAndListenWithCandidates(dir, "127.0.0.1", 0, []int{primaryPort, fallbackPort})
	if err != nil {
		t.Fatalf("resolveAndListenWithCandidates: %v", err)
	}
	defer ln.Close()

	if cfg.Port != primaryPort {
		t.Fatalf("expected primary port %d when free, got %d", primaryPort, cfg.Port)
	}
	if cfg.InstallID != "550e8400-e29b-41d4-a716-446655440000" {
		t.Fatalf("expected InstallID preserved, got %q", cfg.InstallID)
	}
	if cfg.TelemetryEnabled == nil || *cfg.TelemetryEnabled {
		t.Fatalf("expected TelemetryEnabled=false preserved, got %v", cfg.TelemetryEnabled)
	}
	if !cfg.TelemetryNoticeSeen {
		t.Fatalf("expected TelemetryNoticeSeen=true preserved")
	}
	if cfg.TelemetryEndpoint != "https://custom-telemetry.example/v1/event" {
		t.Fatalf("expected TelemetryEndpoint preserved, got %q", cfg.TelemetryEndpoint)
	}
}
