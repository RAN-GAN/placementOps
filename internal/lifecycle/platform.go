package lifecycle

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

const (
	windowsTaskName = "PlacementOps"
	launchdLabel    = "com.placementops.web"
	systemdUnit     = "placementops.service"
)

func commandPath(name string) string {
	p, err := exec.LookPath(name)
	if err != nil {
		return ""
	}
	return p
}

func runQuiet(name string, args ...string) (string, error) {
	cmd := exec.Command(name, args...)
	out, err := cmd.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

func systemdServicePath() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "systemd", "user", systemdUnit)
}

func systemdAvailable() bool {
	if commandPath("systemctl") == "" {
		return false
	}
	_, err := os.Stat(systemdServicePath())
	return err == nil
}

func launchdPlistPath() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Library", "LaunchAgents", launchdLabel+".plist")
}

func launchdAvailable() bool {
	if commandPath("launchctl") == "" {
		return false
	}
	_, err := os.Stat(launchdPlistPath())
	return err == nil
}

func launchdDomain() string {
	return fmt.Sprintf("gui/%d", currentUID())
}

func launchdServiceTarget() string {
	return launchdDomain() + "/" + launchdLabel
}

func windowsTaskExists() bool {
	if commandPath("schtasks") == "" {
		return false
	}
	_, err := runQuiet("schtasks", "/Query", "/TN", windowsTaskName)
	return err == nil
}

// platformStopOwnUnitNonBlocking asks systemd to stop the placementops unit
// when this process is running inside it, without blocking the caller.
func platformStopOwnUnitNonBlocking() {
	if runtime.GOOS != "linux" || !systemdAvailable() {
		return
	}
	cgroup, err := os.ReadFile("/proc/self/cgroup")
	if err != nil || !strings.Contains(string(cgroup), systemdUnit) {
		return
	}
	_, _ = runQuiet("systemctl", "--user", "stop", "--no-block", systemdUnit)
}

func platformStop(dataDir string) error {
	switch runtime.GOOS {
	case "linux":
		if systemdAvailable() {
			_, err := runQuiet("systemctl", "--user", "stop", systemdUnit)
			return err
		}
	case "darwin":
		if launchdAvailable() {
			plist := launchdPlistPath()
			if _, err := runQuiet("launchctl", "bootout", launchdDomain(), plist); err != nil {
				_, _ = runQuiet("launchctl", "unload", plist)
			}
		}
	case "windows":
		if windowsTaskExists() {
			_, err := runQuiet("schtasks", "/End", "/TN", windowsTaskName)
			return err
		}
	}
	return nil
}

func platformStart(dataDir string) error {
	switch runtime.GOOS {
	case "linux":
		if systemdAvailable() {
			out, err := runQuiet("systemctl", "--user", "start", systemdUnit)
			if err != nil {
				return fmt.Errorf("systemctl start failed: %w: %s", err, out)
			}
			return nil
		}
	case "darwin":
		if launchdAvailable() {
			plist := launchdPlistPath()
			out, err := runQuiet("launchctl", "bootstrap", launchdDomain(), plist)
			if err != nil {
				if _, loadErr := runQuiet("launchctl", "load", "-w", plist); loadErr != nil {
					return fmt.Errorf("launchctl start failed: %w: %s", err, strings.TrimSpace(out))
				}
			}
			return nil
		}
	case "windows":
		if windowsTaskExists() {
			out, err := runQuiet("schtasks", "/Run", "/TN", windowsTaskName)
			if err != nil {
				return fmt.Errorf("task scheduler start failed: %w: %s", err, out)
			}
			return nil
		}
	}
	return spawnBackground(dataDir)
}

func platformDisableAutostart(dataDir string) error {
	switch runtime.GOOS {
	case "linux":
		if systemdAvailable() {
			out, err := runQuiet("systemctl", "--user", "disable", systemdUnit)
			if err != nil {
				return fmt.Errorf("systemctl disable failed: %w: %s", err, out)
			}
		}
	case "darwin":
		if launchdAvailable() {
			out, err := runQuiet("launchctl", "disable", launchdServiceTarget())
			if err != nil {
				return fmt.Errorf("launchctl disable failed: %w: %s", err, out)
			}
		}
	case "windows":
		if windowsTaskExists() {
			out, err := runQuiet("schtasks", "/Change", "/TN", windowsTaskName, "/DISABLE")
			if err != nil {
				return fmt.Errorf("task scheduler disable failed: %w: %s", err, out)
			}
		}
	}
	return nil
}

func platformEnableAutostart(dataDir string) error {
	switch runtime.GOOS {
	case "linux":
		if systemdAvailable() {
			out, err := runQuiet("systemctl", "--user", "enable", systemdUnit)
			if err != nil {
				return fmt.Errorf("systemctl enable failed: %w: %s", err, out)
			}
		}
	case "darwin":
		if launchdAvailable() {
			out, err := runQuiet("launchctl", "enable", launchdServiceTarget())
			if err != nil {
				return fmt.Errorf("launchctl enable failed: %w: %s", err, out)
			}
		}
	case "windows":
		if windowsTaskExists() {
			out, err := runQuiet("schtasks", "/Change", "/TN", windowsTaskName, "/ENABLE")
			if err != nil {
				return fmt.Errorf("task scheduler enable failed: %w: %s", err, out)
			}
		}
	}
	return nil
}

func platformAutostartEnabled(dataDir string) bool {
	switch runtime.GOOS {
	case "linux":
		if !systemdAvailable() {
			return false
		}
		out, err := runQuiet("systemctl", "--user", "is-enabled", systemdUnit)
		return err == nil && strings.TrimSpace(out) == "enabled"
	case "darwin":
		if !launchdAvailable() {
			return false
		}
		out, err := runQuiet("launchctl", "print-disabled", launchdDomain())
		if err == nil && strings.Contains(out, `"`+launchdLabel+`" => disabled`) {
			return false
		}
		return true
	case "windows":
		return windowsTaskExists() && !IsPaused(dataDir)
	}
	return false
}

// ServiceManager returns a short label for the active background supervisor.
func ServiceManager() string {
	switch runtime.GOOS {
	case "linux":
		if systemdAvailable() {
			return "systemd (" + systemdUnit + ")"
		}
	case "darwin":
		if launchdAvailable() {
			return "launchd (" + launchdLabel + ")"
		}
	case "windows":
		if windowsTaskExists() {
			return "Task Scheduler (" + windowsTaskName + ")"
		}
	}
	return "background process"
}

func spawnBackground(dataDir string) error {
	exe, err := os.Executable()
	if err != nil || strings.TrimSpace(exe) == "" {
		if err != nil {
			return err
		}
		return errors.New("could not resolve placementOps executable")
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	if err := os.MkdirAll(dataDir, 0755); err != nil {
		return err
	}
	logPath := filepath.Join(dataDir, "web.log")
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		return err
	}
	defer logFile.Close()

	cmd := exec.Command(exe, "--data-dir", dataDir, "web")
	cmd.Dir = dataDir
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	configureDetached(cmd)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("failed to start PlacementOps in background: %w", err)
	}
	_ = cmd.Process.Release()
	return nil
}

func parsePID(raw string) int {
	pid, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || pid <= 0 {
		return 0
	}
	return pid
}
