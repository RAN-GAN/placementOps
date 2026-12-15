package config

import (
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// DefaultPortCandidates defines the auto-selection fallback order.
var DefaultPortCandidates = []int{80, 8080, 1708}

// Config stores persistent local settings under <dataDir>/config.json.
type Config struct {
	Host                string `json:"host"`
	Port                int    `json:"port"`
	URL                 string `json:"url"`
	InstallID           string `json:"install_id,omitempty"`
	TelemetryEnabled    *bool  `json:"telemetry_enabled,omitempty"`
	TelemetryEndpoint   string `json:"telemetry_endpoint,omitempty"`
	TelemetryNoticeSeen bool   `json:"telemetry_notice_seen,omitempty"`
}

// ConfigPath returns the config.json path inside dataDir.
func ConfigPath(dataDir string) string {
	return filepath.Join(dataDir, "config.json")
}

// FormatURL returns the canonical placement.localhost URL for port.
func FormatURL(port int) string {
	if port == 80 {
		return "http://placement.localhost"
	}
	return fmt.Sprintf("http://placement.localhost:%d", port)
}

// Load reads <dataDir>/config.json. Missing files return an empty Config and nil error.
func Load(dataDir string) (Config, error) {
	var cfg Config
	raw, err := os.ReadFile(ConfigPath(dataDir))
	if err != nil {
		if os.IsNotExist(err) {
			return cfg, nil
		}
		return cfg, err
	}
	if strings.TrimSpace(string(raw)) == "" {
		return cfg, nil
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

// Save atomically writes cfg to <dataDir>/config.json.
func Save(dataDir string, cfg Config) error {
	if cfg.Host == "" {
		cfg.Host = "127.0.0.1"
	}
	if cfg.Port > 0 && cfg.URL == "" {
		cfg.URL = FormatURL(cfg.Port)
	}
	if err := os.MkdirAll(dataDir, 0755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	raw = append(raw, '\n')

	target := ConfigPath(dataDir)
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, raw, 0644); err != nil {
		return err
	}
	return os.Rename(tmp, target)
}

// ResolveAndListen binds the requested port or auto-selects from the saved
// config port and DefaultPortCandidates (80 -> 8080 -> 1708), persisting the
// chosen configuration to <dataDir>/config.json.
func ResolveAndListen(dataDir, host string, requestedPort int) (net.Listener, Config, error) {
	return resolveAndListenWithCandidates(dataDir, host, requestedPort, DefaultPortCandidates)
}

func resolveAndListenWithCandidates(dataDir, host string, requestedPort int, defaultCandidates []int) (net.Listener, Config, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		host = "127.0.0.1"
	}

	existing, _ := Load(dataDir)

	if requestedPort > 0 {
		addr := net.JoinHostPort(host, strconv.Itoa(requestedPort))
		ln, err := net.Listen("tcp", addr)
		if err != nil {
			return nil, Config{}, fmt.Errorf("listen %s: %w", addr, err)
		}
		cfg := Config{
			Host:                host,
			Port:                requestedPort,
			URL:                 FormatURL(requestedPort),
			InstallID:           existing.InstallID,
			TelemetryEnabled:    existing.TelemetryEnabled,
			TelemetryEndpoint:   existing.TelemetryEndpoint,
			TelemetryNoticeSeen: existing.TelemetryNoticeSeen,
		}
		if err := Save(dataDir, cfg); err != nil {
			_ = ln.Close()
			return nil, Config{}, fmt.Errorf("save config: %w", err)
		}
		return ln, cfg, nil
	}

	candidates := make([]int, 0, len(defaultCandidates)+1)
	seen := map[int]bool{}
	// Always prefer port 80 (or the highest-priority candidate) first when available,
	// while keeping any previously selected fallback port ahead of lower-priority ones.
	if len(defaultCandidates) > 0 {
		candidates = append(candidates, defaultCandidates[0])
		seen[defaultCandidates[0]] = true
	}
	if existing.Port > 0 && !seen[existing.Port] {
		candidates = append(candidates, existing.Port)
		seen[existing.Port] = true
	}
	for _, p := range defaultCandidates {
		if !seen[p] {
			candidates = append(candidates, p)
			seen[p] = true
		}
	}

	var errs []string
	for _, p := range candidates {
		addr := net.JoinHostPort(host, strconv.Itoa(p))
		ln, err := net.Listen("tcp", addr)
		if err != nil {
			errs = append(errs, fmt.Sprintf("%s: %v", addr, err))
			continue
		}
		cfg := Config{
			Host:                host,
			Port:                p,
			URL:                 FormatURL(p),
			InstallID:           existing.InstallID,
			TelemetryEnabled:    existing.TelemetryEnabled,
			TelemetryEndpoint:   existing.TelemetryEndpoint,
			TelemetryNoticeSeen: existing.TelemetryNoticeSeen,
		}
		if err := Save(dataDir, cfg); err != nil {
			_ = ln.Close()
			return nil, Config{}, fmt.Errorf("save config: %w", err)
		}
		return ln, cfg, nil
	}

	return nil, Config{}, fmt.Errorf("no candidate port available (%s)", strings.Join(errs, "; "))
}
