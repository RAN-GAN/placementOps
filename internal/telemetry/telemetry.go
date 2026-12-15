package telemetry

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"placement-tracker/internal/config"
	"placement-tracker/internal/updater"
)

// DefaultTelemetryEndpoint is the production Cloudflare Worker ingestion URL.
// The worker accepts events at POST /v1/event.
const DefaultTelemetryEndpoint = "https://placementops-telemetry.pradeepmojo1708.workers.dev/v1/event"

// DefaultEndpoint is the Cloudflare Worker ingestion URL used when neither
// config.json (telemetry_endpoint) nor PLACEMENT_TELEMETRY_URL provides one.
// It can be overridden at build time via:
//
//	-ldflags "-X placement-tracker/internal/telemetry.DefaultEndpoint=https://.../v1/event"
//
// or overridden at runtime via PLACEMENT_TELEMETRY_URL.
var DefaultEndpoint = DefaultTelemetryEndpoint

const defaultHTTPTimeout = 1500 * time.Millisecond

// Event names allowlisted by the Cloudflare Worker.
const (
	EventWebStart           = "web_start"
	EventDriveCreated       = "drive_created"
	EventDriveUpdated       = "drive_updated"
	EventDriveStatusChanged = "drive_status_changed"
	EventDriveDeleted       = "drive_deleted"
	EventAgentRun           = "agent_run"
	EventResumeCompiled     = "resume_compiled"
	EventCLICommand         = "cli_command"
	EventSelfUpdate         = "self_update"
	EventTimeSpent          = "time_spent"
)

// Event describes an anonymous usage event sent to the Cloudflare Worker.
type Event struct {
	Event          string `json:"event"`
	Command        string `json:"command,omitempty"`
	Feature        string `json:"feature,omitempty"`
	Status         string `json:"status,omitempty"`
	View           string `json:"view,omitempty"`
	Source         string `json:"source,omitempty"`
	Verdict        string `json:"verdict,omitempty"`
	DurationMs     *int64 `json:"duration_ms,omitempty"`
	HasAttachments *bool  `json:"has_attachments,omitempty"`
	DidMutateDrive *bool  `json:"did_mutate_drive,omitempty"`
}

// wireEvent is the exact JSON payload transmitted over HTTP.
type wireEvent struct {
	InstallID      string `json:"install_id"`
	Event          string `json:"event"`
	Command        string `json:"command,omitempty"`
	Feature        string `json:"feature,omitempty"`
	Status         string `json:"status,omitempty"`
	View           string `json:"view,omitempty"`
	Source         string `json:"source,omitempty"`
	Verdict        string `json:"verdict,omitempty"`
	DurationMs     *int64 `json:"duration_ms,omitempty"`
	HasAttachments *bool  `json:"has_attachments,omitempty"`
	DidMutateDrive *bool  `json:"did_mutate_drive,omitempty"`
	IsExistingUser *bool  `json:"is_existing_user,omitempty"`
	DrivesBucket   string `json:"drives_bucket,omitempty"`
	Version        string `json:"version"`
	OS             string `json:"os"`
	Arch           string `json:"arch"`
}

// StatusSnapshot reports current telemetry settings and opt-out state.
type StatusSnapshot struct {
	Enabled       bool   `json:"enabled"`
	ConfigEnabled bool   `json:"config_enabled"`
	NoticeSeen    bool   `json:"notice_seen"`
	Reason        string `json:"reason"`
	InstallID     string `json:"install_id,omitempty"`
	Configured    bool   `json:"configured"`
}

// Client sends non-blocking anonymous usage events and batches active UI time.
type Client struct {
	mu           sync.Mutex
	dataDir      string
	endpoint     string
	version      string
	installID    string
	enabled      bool
	cfgEnabled   bool
	noticeSeen   bool
	reason       string
	firstInstall bool
	existingUser *bool
	drivesBucket string
	debug        bool
	httpClient   *http.Client
	wg           sync.WaitGroup
	activeSec    map[string]int
}

// New initializes a telemetry client for dataDir.
// Never returns an error; all telemetry failures degrade into a no-op.
func New(dataDir string) *Client {
	return newWithVersion(dataDir, updater.Version, nil)
}

func newWithVersion(dataDir, version string, httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: defaultHTTPTimeout}
	}
	debug := isTruthyEnv("PLACEMENT_TELEMETRY_DEBUG")

	cfg, cfgErr := config.Load(dataDir)
	if cfgErr == nil && strings.TrimSpace(cfg.TelemetryEndpoint) == "" {
		if def := strings.TrimSpace(DefaultEndpoint); def != "" {
			cfg.TelemetryEndpoint = def
			// Migrate existing installations on first run after an update.
			if _, statErr := os.Stat(config.ConfigPath(dataDir)); statErr == nil {
				if err := config.Save(dataDir, cfg); err != nil && debug {
					fmt.Fprintf(os.Stderr, "[telemetry] save endpoint failed: %v\n", err)
				}
			}
		}
	}
	endpoint := strings.TrimSpace(os.Getenv("PLACEMENT_TELEMETRY_URL"))
	if endpoint == "" {
		endpoint = strings.TrimSpace(cfg.TelemetryEndpoint)
	}
	if endpoint == "" {
		endpoint = strings.TrimSpace(DefaultEndpoint)
	}

	cfgEnabled := true
	if cfg.TelemetryEnabled != nil {
		cfgEnabled = *cfg.TelemetryEnabled
	}

	c := &Client{
		dataDir:    dataDir,
		endpoint:   endpoint,
		version:    normalizeVersion(version),
		installID:  cfg.InstallID,
		cfgEnabled: cfgEnabled,
		noticeSeen: cfg.TelemetryNoticeSeen,
		debug:      debug,
		httpClient: httpClient,
		activeSec:  map[string]int{},
	}
	c.recomputeLocked()
	if c.enabled {
		c.ensureInstallIDLocked(&cfg)
	}
	return c
}

// EnsureEndpoint persists the default ingestion endpoint into config.json when
// telemetry_endpoint is missing. Existing custom endpoints and opt-outs are
// preserved untouched.
func EnsureEndpoint(dataDir string) (endpoint string, changed bool, err error) {
	cfg, err := config.Load(dataDir)
	if err != nil {
		return "", false, err
	}
	if existing := strings.TrimSpace(cfg.TelemetryEndpoint); existing != "" {
		return existing, false, nil
	}
	def := strings.TrimSpace(DefaultEndpoint)
	if def == "" {
		return "", false, nil
	}
	cfg.TelemetryEndpoint = def
	if err := config.Save(dataDir, cfg); err != nil {
		return "", false, err
	}
	return def, true, nil
}

func (c *Client) recomputeLocked() {
	if c.endpoint == "" {
		c.enabled = false
		c.reason = "endpoint_unconfigured"
		return
	}
	if isTruthyEnv("DO_NOT_TRACK") {
		c.enabled = false
		c.reason = "DO_NOT_TRACK"
		return
	}
	if isFalsyEnv("PLACEMENT_TELEMETRY") {
		c.enabled = false
		c.reason = "PLACEMENT_TELEMETRY"
		return
	}
	if isTruthyEnv("CI") && strings.TrimSpace(os.Getenv("PLACEMENT_TELEMETRY_URL")) == "" {
		c.enabled = false
		c.reason = "CI"
		return
	}
	if !c.cfgEnabled {
		c.enabled = false
		c.reason = "user_disabled"
		return
	}
	if updater.IsDevVersion(c.version) && !c.debug && strings.TrimSpace(os.Getenv("PLACEMENT_TELEMETRY_URL")) == "" {
		c.enabled = false
		c.reason = "dev_build"
		return
	}
	c.enabled = true
	c.reason = "enabled"
}

func (c *Client) ensureInstallIDLocked(cfg *config.Config) {
	if c.installID != "" {
		return
	}
	id, err := newUUIDv4()
	if err != nil {
		c.enabled = false
		c.reason = "uuid_error"
		return
	}
	c.installID = id
	c.firstInstall = true
	existing := detectExistingInstall(c.dataDir)
	c.existingUser = &existing

	cfg.InstallID = id
	if err := config.Save(c.dataDir, *cfg); err != nil && c.debug {
		fmt.Fprintf(os.Stderr, "[telemetry] save install_id failed: %v\n", err)
	}
}

// SetDrivesCount records a coarse bucket for first-run existing-user backfill.
func (c *Client) SetDrivesCount(count int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	switch {
	case count <= 0:
		c.drivesBucket = "0"
	case count <= 5:
		c.drivesBucket = "1-5"
	case count <= 20:
		c.drivesBucket = "6-20"
	default:
		c.drivesBucket = "20+"
	}
}

// Status returns the current telemetry configuration and effective state.
func (c *Client) Status() StatusSnapshot {
	c.mu.Lock()
	defer c.mu.Unlock()
	return StatusSnapshot{
		Enabled:       c.enabled,
		ConfigEnabled: c.cfgEnabled,
		NoticeSeen:    c.noticeSeen,
		Reason:        c.reason,
		InstallID:     c.installID,
		Configured:    c.endpoint != "",
	}
}

// SetPreferences updates telemetry_enabled and telemetry_notice_seen in config.json.
func (c *Client) SetPreferences(enabled *bool, noticeSeen *bool) (StatusSnapshot, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	cfg, err := config.Load(c.dataDir)
	if err != nil {
		return StatusSnapshot{}, err
	}
	if enabled != nil {
		v := *enabled
		cfg.TelemetryEnabled = &v
		c.cfgEnabled = v
	}
	if noticeSeen != nil {
		cfg.TelemetryNoticeSeen = *noticeSeen
		c.noticeSeen = *noticeSeen
	}
	c.recomputeLocked()
	if c.enabled && cfg.InstallID == "" {
		id, uErr := newUUIDv4()
		if uErr == nil {
			cfg.InstallID = id
			c.installID = id
			c.firstInstall = true
			existing := detectExistingInstall(c.dataDir)
			c.existingUser = &existing
		}
	}
	if err := config.Save(c.dataDir, cfg); err != nil {
		return StatusSnapshot{}, err
	}
	return StatusSnapshot{
		Enabled:       c.enabled,
		ConfigEnabled: c.cfgEnabled,
		NoticeSeen:    c.noticeSeen,
		Reason:        c.reason,
		InstallID:     c.installID,
		Configured:    c.endpoint != "",
	}, nil
}

// Track enqueues an anonymous event for asynchronous delivery.
// It never blocks the caller and drops silently on failure.
func (c *Client) Track(ev Event) {
	if c == nil || ev.Event == "" {
		return
	}

	c.mu.Lock()
	if !c.enabled || c.installID == "" || c.endpoint == "" {
		c.mu.Unlock()
		return
	}
	payload := wireEvent{
		InstallID:      c.installID,
		Event:          ev.Event,
		Command:        ev.Command,
		Feature:        ev.Feature,
		Status:         ev.Status,
		View:           ev.View,
		Source:         ev.Source,
		Verdict:        ev.Verdict,
		DurationMs:     ev.DurationMs,
		HasAttachments: ev.HasAttachments,
		DidMutateDrive: ev.DidMutateDrive,
		Version:        c.version,
		OS:             runtime.GOOS,
		Arch:           runtime.GOARCH,
	}
	if c.firstInstall {
		payload.IsExistingUser = c.existingUser
		payload.DrivesBucket = c.drivesBucket
		c.firstInstall = false
	}
	endpoint := c.endpoint
	debug := c.debug
	client := c.httpClient
	c.wg.Add(1)
	c.mu.Unlock()

	go func() {
		defer c.wg.Done()
		body, err := json.Marshal(payload)
		if err != nil {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), defaultHTTPTimeout)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			if debug {
				fmt.Fprintf(os.Stderr, "[telemetry] post failed: %v\n", err)
			}
			return
		}
		_ = resp.Body.Close()
		if debug && resp.StatusCode >= 400 {
			fmt.Fprintf(os.Stderr, "[telemetry] server returned HTTP %d\n", resp.StatusCode)
		}
	}()
}

// RecordActiveTime accumulates active dashboard seconds per view in memory.
func (c *Client) RecordActiveTime(view string, seconds int) {
	if c == nil || seconds <= 0 {
		return
	}
	if seconds > 300 {
		seconds = 300
	}
	view = strings.TrimSpace(view)
	if view == "" {
		view = "pipeline"
	}
	c.mu.Lock()
	if c.enabled {
		c.activeSec[view] += seconds
	}
	c.mu.Unlock()
}

// FlushActiveTime emits accumulated active dashboard time as time_spent events.
func (c *Client) FlushActiveTime() {
	if c == nil {
		return
	}
	c.mu.Lock()
	if !c.enabled || len(c.activeSec) == 0 {
		c.activeSec = map[string]int{}
		c.mu.Unlock()
		return
	}
	snapshot := c.activeSec
	c.activeSec = map[string]int{}
	c.mu.Unlock()

	for view, sec := range snapshot {
		if sec <= 0 {
			continue
		}
		durMs := int64(sec) * 1000
		c.Track(Event{
			Event:      EventTimeSpent,
			View:       view,
			DurationMs: &durMs,
		})
	}
}

// Flush waits up to timeout for pending telemetry HTTP calls to finish.
func (c *Client) Flush(timeout time.Duration) {
	if c == nil {
		return
	}
	c.FlushActiveTime()
	done := make(chan struct{})
	go func() {
		c.wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(timeout):
	}
}

// StartActiveTimeLoop periodically flushes accumulated dashboard active time until ctx is done.
func (c *Client) StartActiveTimeLoop(ctx context.Context, interval time.Duration) {
	if c == nil {
		return
	}
	if interval <= 0 {
		interval = 5 * time.Minute
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			c.FlushActiveTime()
			return
		case <-ticker.C:
			c.FlushActiveTime()
		}
	}
}

func detectExistingInstall(dataDir string) bool {
	if dataDir == "" {
		return false
	}
	if _, err := os.Stat(filepath.Join(dataDir, "profile.json")); err == nil {
		return true
	}
	if info, err := os.Stat(filepath.Join(dataDir, "reports")); err == nil && info.IsDir() {
		if entries, err := os.ReadDir(filepath.Join(dataDir, "reports")); err == nil && len(entries) > 0 {
			return true
		}
	}
	return false
}

func normalizeVersion(v string) string {
	v = strings.TrimSpace(v)
	if v == "" {
		return "dev"
	}
	return v
}

func isTruthyEnv(name string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(name))) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

func isFalsyEnv(name string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(name))) {
	case "0", "false", "no", "off", "disabled":
		return true
	default:
		return false
	}
}

func newUUIDv4() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}
