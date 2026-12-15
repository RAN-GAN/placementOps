// Package lifecycle controls the local PlacementOps server process: graceful
// quit, start, and exam-mode pause/resume (which also toggles auto-start).
package lifecycle

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"placement-tracker/internal/config"
)

const (
	// PausedMarker is created in the data directory when auto-start is paused.
	PausedMarker = ".placement-paused"
	// pidFile stores the running web server PID for fallback shutdown.
	pidFile = "web.pid"
)

// PIDPath returns the path of the web server PID file.
func PIDPath(dataDir string) string {
	return filepath.Join(dataDir, pidFile)
}

// PausedMarkerPath returns the path of the exam-mode pause marker.
func PausedMarkerPath(dataDir string) string {
	return filepath.Join(dataDir, PausedMarker)
}

// WritePID records the current process as the running web server.
func WritePID(dataDir string) error {
	if err := os.MkdirAll(dataDir, 0755); err != nil {
		return err
	}
	return os.WriteFile(PIDPath(dataDir), []byte(strconv.Itoa(os.Getpid())+"\n"), 0644)
}

// RemovePID removes the PID file if it belongs to the current process.
func RemovePID(dataDir string) {
	pid := readPID(dataDir)
	if pid == 0 || pid == os.Getpid() {
		_ = os.Remove(PIDPath(dataDir))
	}
}

func readPID(dataDir string) int {
	raw, err := os.ReadFile(PIDPath(dataDir))
	if err != nil {
		return 0
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || pid <= 0 {
		return 0
	}
	return pid
}

// IsPaused reports whether exam-mode pause is active.
func IsPaused(dataDir string) bool {
	_, err := os.Stat(PausedMarkerPath(dataDir))
	return err == nil
}

// URL returns the local dashboard URL from config.json.
func URL(dataDir string) string {
	cfg, err := config.Load(dataDir)
	if err == nil {
		if cfg.URL != "" {
			return cfg.URL
		}
		if cfg.Port > 0 {
			return config.FormatURL(cfg.Port)
		}
	}
	return config.FormatURL(80)
}

func localBaseURL(dataDir string) string {
	cfg, err := config.Load(dataDir)
	if err == nil && cfg.Port > 0 {
		host := strings.TrimSpace(cfg.Host)
		if host == "" || host == "0.0.0.0" || host == "::" || host == "[::]" {
			host = "127.0.0.1"
		}
		return "http://" + joinHostPort(host, cfg.Port)
	}
	if err == nil && strings.TrimSpace(cfg.URL) != "" {
		return strings.TrimRight(strings.TrimSpace(cfg.URL), "/")
	}
	return "http://127.0.0.1:80"
}

func joinHostPort(host string, port int) string {
	if strings.Contains(host, ":") && !strings.HasPrefix(host, "[") {
		host = "[" + host + "]"
	}
	return host + ":" + strconv.Itoa(port)
}

// IsRunning reports whether the local PlacementOps server answers /api/health.
func IsRunning(dataDir string) bool {
	client := &http.Client{Timeout: 800 * time.Millisecond}
	resp, err := client.Get(localBaseURL(dataDir) + "/api/health")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return false
	}
	var payload struct {
		OK bool `json:"ok"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&payload); err != nil {
		return false
	}
	return payload.OK
}

// WaitHealthy polls until the server answers health checks or the timeout ends.
func WaitHealthy(dataDir string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for {
		if IsRunning(dataDir) {
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("server did not become healthy within %s", timeout)
		}
		time.Sleep(150 * time.Millisecond)
	}
}

// WaitStopped polls until the server stops answering health checks.
func WaitStopped(dataDir string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for {
		if !IsRunning(dataDir) {
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("server still responding after %s", timeout)
		}
		time.Sleep(150 * time.Millisecond)
	}
}

func requestQuit(dataDir string, pause bool) error {
	body, _ := json.Marshal(map[string]bool{"pause": pause})
	req, err := http.NewRequest(http.MethodPost, localBaseURL(dataDir)+"/api/quit", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 16<<10))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("quit endpoint returned %s", resp.Status)
	}
	return nil
}

// Quit gracefully stops the running server and its background supervisor entry
// if one is active. Auto-start is left unchanged; use Pause for exam mode.
func Quit(dataDir string) error {
	wasRunning := IsRunning(dataDir)
	if wasRunning {
		_ = requestQuit(dataDir, false)
		_ = WaitStopped(dataDir, 5*time.Second)
	}

	// Stop the platform supervisor entry too (systemd/launchd/Task Scheduler).
	_ = platformStop(dataDir)

	// Give a graceful in-flight shutdown time to close workers and flush data.
	if wasRunning {
		deadline := time.Now().Add(8 * time.Second)
		for {
			if !IsRunning(dataDir) && !pidAlive(dataDir) {
				break
			}
			if time.Now().After(deadline) {
				break
			}
			time.Sleep(150 * time.Millisecond)
		}

		if pid := readPID(dataDir); pid > 0 && processAlive(pid) {
			terminatePID(pid, false)
			waitForProcessExit(pid, 2*time.Second)
			if processAlive(pid) {
				terminatePID(pid, true)
				waitForProcessExit(pid, time.Second)
			}
		}
	}

	if IsRunning(dataDir) || pidAlive(dataDir) {
		return errors.New("PlacementOps is still running; stop it manually and try again")
	}
	return nil
}

func pidAlive(dataDir string) bool {
	pid := readPID(dataDir)
	return pid > 0 && processAlive(pid)
}

func waitForProcessExit(pid int, timeout time.Duration) {
	deadline := time.Now().Add(timeout)
	for processAlive(pid) && time.Now().Before(deadline) {
		time.Sleep(100 * time.Millisecond)
	}
}

// PauseAutostart disables auto-start and records the paused marker without
// touching the running server. Used by the dashboard quit handler and Pause.
func PauseAutostart(dataDir string) error {
	if err := DisableAutostart(dataDir); err != nil {
		return err
	}
	if err := os.MkdirAll(dataDir, 0755); err != nil {
		return err
	}
	if err := os.WriteFile(PausedMarkerPath(dataDir), []byte(time.Now().UTC().Format(time.RFC3339)+"\n"), 0644); err != nil {
		return err
	}
	// If we are running under systemd, ask it to stop this unit without
	// blocking. This cancels an immediate restart even for older units
	// configured with Restart=always.
	platformStopOwnUnitNonBlocking()
	return nil
}

// PrepareDashboardQuit handles side effects requested by the dashboard quit
// endpoint: optionally pausing auto-start and preventing the current supervisor
// entry from immediately restarting this process.
func PrepareDashboardQuit(dataDir string, pause bool) error {
	if pause {
		return PauseAutostart(dataDir)
	}
	platformStopOwnUnitNonBlocking()
	return nil
}

// Pause stops PlacementOps and disables auto-start (exam mode).
func Pause(dataDir string) error {
	if err := Quit(dataDir); err != nil {
		return err
	}
	return PauseAutostart(dataDir)
}

// Start launches PlacementOps now without changing auto-start state.
func Start(dataDir string) error {
	if IsRunning(dataDir) {
		return nil
	}
	if err := platformStart(dataDir); err != nil {
		return err
	}
	return WaitHealthy(dataDir, 15*time.Second)
}

// Resume re-enables auto-start, clears exam-mode pause, and starts PlacementOps.
func Resume(dataDir string) error {
	if err := EnableAutostart(dataDir); err != nil {
		return err
	}
	_ = os.Remove(PausedMarkerPath(dataDir))
	return Start(dataDir)
}

// DisableAutostart turns off login/boot auto-start for the installed service.
func DisableAutostart(dataDir string) error {
	return platformDisableAutostart(dataDir)
}

// EnableAutostart turns on login/boot auto-start for the installed service.
func EnableAutostart(dataDir string) error {
	return platformEnableAutostart(dataDir)
}

// AutostartEnabled reports whether the installed service is enabled.
func AutostartEnabled(dataDir string) bool {
	return platformAutostartEnabled(dataDir)
}
