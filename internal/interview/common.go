package interview

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	defaultPTYRows  = 100
	defaultPTYCols  = 120
	autoStartSignal = "Hello, I am ready."
)

var (
	// ErrSessionActive indicates a spoken mock interview is already running.
	ErrSessionActive = errors.New("a mock interview session is already active; stop it before starting another")
	// ErrSessionNotFound indicates the requested session ID does not exist.
	ErrSessionNotFound = errors.New("mock interview session not found")
	// ErrPTYUnsupported indicates the current OS/environment does not support PTY sessions.
	ErrPTYUnsupported = errors.New("PTY-based spoken mock interviews require POSIX PTY or Windows 10 (1809+) ConPTY")
)

// Availability describes whether mock interview PTY sessions can be launched.
type Availability struct {
	Available       bool   `json:"available"`
	PTYSupported    bool   `json:"pty_supported"`
	Path            string `json:"path,omitempty"`
	Version         string `json:"version,omitempty"`
	Authenticated   bool   `json:"authenticated"`
	AuthMode        string `json:"auth_mode,omitempty"`
	AuthDetail      string `json:"auth_detail,omitempty"`
	Error           string `json:"error,omitempty"`
	ActiveSessionID string `json:"active_session_id,omitempty"`
	ActiveState     string `json:"active_state,omitempty"`
}

// ManagerConfig configures the PTY mock interview manager.
type ManagerConfig struct {
	Binary                string
	ExtraEnv              []string
	VoiceTriggerDelay     time.Duration
	VoiceStartSignalDelay time.Duration
	AuthGrace             time.Duration
	AgentEndGrace         time.Duration
	StopVoiceGrace        time.Duration
	StopExitGrace         time.Duration
	KillGrace             time.Duration
	DisableAutoVoice      bool
	EnableAutoStartSignal bool
}

func (c ManagerConfig) withDefaults() ManagerConfig {
	if c.VoiceTriggerDelay <= 0 {
		c.VoiceTriggerDelay = 1200 * time.Millisecond
	}
	if c.VoiceStartSignalDelay <= 0 {
		c.VoiceStartSignalDelay = 400 * time.Millisecond
	}
	if c.AuthGrace <= 0 {
		c.AuthGrace = 10 * time.Second
	}
	if c.AgentEndGrace <= 0 {
		c.AgentEndGrace = 3500 * time.Millisecond
	}
	if c.StopVoiceGrace <= 0 {
		c.StopVoiceGrace = 1200 * time.Millisecond
	}
	if c.StopExitGrace <= 0 {
		c.StopExitGrace = 800 * time.Millisecond
	}
	if c.KillGrace <= 0 {
		c.KillGrace = 800 * time.Millisecond
	}
	return c
}

func newSessionID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("iv-%d", time.Now().UnixNano())
	}
	return "iv-" + hex.EncodeToString(buf)
}

// filterInterviewEnv keeps host audio/auth variables needed by agy (/voice live)
// while removing PLACEMENT_* variables so the interview agent remains isolated
// from the tracker database and API.
func filterInterviewEnv(base, extra []string) []string {
	merged := make([]string, 0, len(base)+len(extra)+2)
	setOrReplace := func(kv string) {
		key, _, ok := strings.Cut(kv, "=")
		if !ok {
			return
		}
		if strings.HasPrefix(strings.ToUpper(key), "PLACEMENT_") {
			return
		}
		for i, existing := range merged {
			eKey, _, eOK := strings.Cut(existing, "=")
			if eOK && (eKey == key || (runtime.GOOS == "windows" && strings.EqualFold(eKey, key))) {
				merged[i] = kv
				return
			}
		}
		merged = append(merged, kv)
	}

	for _, kv := range base {
		key, _, ok := strings.Cut(kv, "=")
		if !ok || strings.HasPrefix(strings.ToUpper(key), "PLACEMENT_") {
			continue
		}
		merged = append(merged, kv)
	}
	for _, kv := range extra {
		setOrReplace(kv)
	}
	setOrReplace("TERM=xterm-256color")
	setOrReplace("COLORTERM=truecolor")

	// Ensure Linux desktop keyring/D-Bus env vars are present when placement web
	// runs from a minimal shell or systemd unit so agy reuses existing OAuth tokens.
	if runtime.GOOS == "linux" {
		hasKey := func(name string) bool {
			for _, kv := range merged {
				if k, _, ok := strings.Cut(kv, "="); ok && k == name {
					return true
				}
			}
			return false
		}
		uid := strconv.Itoa(os.Getuid())
		runtimeDir := "/run/user/" + uid
		if !hasKey("XDG_RUNTIME_DIR") {
			if info, err := os.Stat(runtimeDir); err == nil && info.IsDir() {
				merged = append(merged, "XDG_RUNTIME_DIR="+runtimeDir)
			}
		}
		if !hasKey("DBUS_SESSION_BUS_ADDRESS") {
			busPath := runtimeDir + "/bus"
			if _, err := os.Stat(busPath); err == nil {
				merged = append(merged, "DBUS_SESSION_BUS_ADDRESS=unix:path="+busPath)
			}
		}
	}
	return merged
}
