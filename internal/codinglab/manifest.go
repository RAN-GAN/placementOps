package codinglab

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"gopkg.in/yaml.v3"
)

// Manifest defines the schema for a Coding Lab challenge.yaml file.
type Manifest struct {
	ID               string             `yaml:"id" json:"id"`
	Title            string             `yaml:"title" json:"title"`
	Version          string             `yaml:"version" json:"version"`
	Language         string             `yaml:"language" json:"language"`
	Difficulty       string             `yaml:"difficulty" json:"difficulty"`
	DurationMinutes  int                `yaml:"duration_minutes" json:"duration_minutes"`
	Description      string             `yaml:"description,omitempty" json:"description,omitempty"`
	Brief            string             `yaml:"brief,omitempty" json:"brief,omitempty"`
	ComposeFile      string             `yaml:"compose_file" json:"compose_file"`
	WorkspaceService string             `yaml:"workspace_service" json:"workspace_service"`
	WorkspaceMount   string             `yaml:"workspace_mount" json:"workspace_mount"`
	Services         map[string]Service `yaml:"services" json:"services"`
	HideInExplorer   []string           `yaml:"hide_in_explorer" json:"hide_in_explorer"`
	IgnorePaths      []string           `yaml:"ignore_paths" json:"ignore_paths"`
	TestRunner       TestRunnerConfig   `yaml:"test_runner" json:"test_runner"`
	// Dir is populated by the registry when loading from disk.
	Dir string `yaml:"-" json:"-"`
}

// Service describes a container service inside a challenge compose stack.
type Service struct {
	ContainerPort int    `yaml:"container_port" json:"container_port"`
	HealthURL     string `yaml:"health_url,omitempty" json:"health_url,omitempty"`
	ExposePreview bool   `yaml:"expose_preview" json:"expose_preview"`
}

// TestRunnerConfig configures how PlacementOps executes the locked test suite.
type TestRunnerConfig struct {
	Command        []string `yaml:"command" json:"command"`
	Format         string   `yaml:"format" json:"format"`
	ReportPath     string   `yaml:"report_path" json:"report_path"`
	TimeoutSeconds int      `yaml:"timeout_seconds" json:"timeout_seconds"`
	User           string   `yaml:"user,omitempty" json:"user,omitempty"`
}

// ParseManifest parses and validates challenge.yaml bytes.
func ParseManifest(data []byte) (*Manifest, error) {
	var m Manifest
	if err := yaml.Unmarshal(data, &m); err != nil {
		return nil, fmt.Errorf("parse manifest yaml: %w", err)
	}
	if err := m.Validate(); err != nil {
		return nil, err
	}
	return &m, nil
}

// LoadManifest reads and validates a challenge.yaml file from disk.
func LoadManifest(path string) (*Manifest, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read manifest %s: %w", path, err)
	}
	m, err := ParseManifest(data)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	m.Dir = filepath.Dir(path)
	return m, nil
}

// Validate checks required fields, path safety, port ranges, and applies defaults.
func (m *Manifest) Validate() error {
	m.ID = strings.TrimSpace(m.ID)
	m.Version = strings.TrimSpace(m.Version)
	m.Title = strings.TrimSpace(m.Title)
	m.Language = strings.TrimSpace(m.Language)
	m.Difficulty = strings.TrimSpace(m.Difficulty)
	m.ComposeFile = strings.TrimSpace(m.ComposeFile)
	m.WorkspaceService = strings.TrimSpace(m.WorkspaceService)
	m.WorkspaceMount = strings.TrimSpace(m.WorkspaceMount)

	if m.ID == "" {
		return fmt.Errorf("missing required field: id")
	}
	if !isSafeIdentifier(m.ID) {
		return fmt.Errorf("invalid id %q: must contain only letters, digits, '-', '_', or '.'", m.ID)
	}
	if m.Version == "" {
		return fmt.Errorf("missing required field: version")
	}
	if !isSafeIdentifier(m.Version) {
		return fmt.Errorf("invalid version %q: must contain only letters, digits, '-', '_', or '.'", m.Version)
	}
	if m.ComposeFile == "" {
		return fmt.Errorf("missing required field: compose_file")
	}
	if err := validateSafeRelPath(m.ComposeFile); err != nil {
		return fmt.Errorf("invalid compose_file %q: %w", m.ComposeFile, err)
	}
	if m.WorkspaceService == "" {
		return fmt.Errorf("missing required field: workspace_service")
	}
	if m.WorkspaceMount == "" {
		return fmt.Errorf("missing required field: workspace_mount")
	}
	if !strings.HasPrefix(m.WorkspaceMount, "/") {
		return fmt.Errorf("workspace_mount %q must be an absolute container path", m.WorkspaceMount)
	}
	if len(m.TestRunner.Command) == 0 {
		return fmt.Errorf("missing required field: test_runner.command")
	}
	for i, arg := range m.TestRunner.Command {
		if strings.TrimSpace(arg) == "" {
			return fmt.Errorf("test_runner.command[%d] must not be empty", i)
		}
	}
	if m.TestRunner.ReportPath != "" {
		rp := strings.TrimSpace(m.TestRunner.ReportPath)
		// Allow relative paths (inside container workspace) without traversal,
		// or absolute container paths under /tmp (read-only image test reports).
		if strings.HasPrefix(rp, "/") {
			if strings.Contains(filepath.ToSlash(rp), "/../") || strings.HasSuffix(rp, "/..") {
				return fmt.Errorf("invalid test_runner.report_path %q: path traversal not allowed", rp)
			}
			clean := filepath.ToSlash(filepath.Clean(rp))
			if !strings.HasPrefix(clean, "/tmp/") && !strings.HasPrefix(clean, strings.TrimRight(m.WorkspaceMount, "/")+"/") {
				return fmt.Errorf("invalid test_runner.report_path %q: absolute path must be under /tmp or workspace_mount", rp)
			}
			m.TestRunner.ReportPath = clean
		} else {
			if err := validateSafeRelPath(rp); err != nil {
				return fmt.Errorf("invalid test_runner.report_path %q: %w", rp, err)
			}
			m.TestRunner.ReportPath = rp
		}
	}
	for name, svc := range m.Services {
		if svc.ContainerPort < 1 || svc.ContainerPort > 65535 {
			return fmt.Errorf("service %q container_port %d out of range 1..65535", name, svc.ContainerPort)
		}
	}
	if m.DurationMinutes <= 0 {
		m.DurationMinutes = 60
	}
	if m.Title == "" {
		m.Title = m.ID
	}
	if m.TestRunner.TimeoutSeconds <= 0 {
		m.TestRunner.TimeoutSeconds = 120
	}
	if strings.TrimSpace(m.TestRunner.User) == "" {
		m.TestRunner.User = "tester"
	} else {
		m.TestRunner.User = strings.TrimSpace(m.TestRunner.User)
	}
	if strings.TrimSpace(m.TestRunner.Format) == "" {
		m.TestRunner.Format = "jest-json"
	} else {
		m.TestRunner.Format = strings.TrimSpace(m.TestRunner.Format)
	}
	return nil
}

func validateSafeRelPath(p string) error {
	slash := filepath.ToSlash(strings.TrimSpace(p))
	if slash == "" {
		return fmt.Errorf("empty path")
	}
	if strings.HasPrefix(slash, "/") || filepath.IsAbs(p) {
		return fmt.Errorf("must be a relative path")
	}
	// Reject Windows drive letter prefixes like C:/foo.
	if len(slash) >= 2 && slash[1] == ':' && ((slash[0] >= 'a' && slash[0] <= 'z') || (slash[0] >= 'A' && slash[0] <= 'Z')) {
		return fmt.Errorf("must be a relative path")
	}
	if strings.ContainsRune(slash, 0) {
		return fmt.Errorf("contains null byte")
	}
	for _, seg := range strings.Split(slash, "/") {
		if seg == ".." {
			return fmt.Errorf("path traversal not allowed")
		}
	}
	return nil
}

func isSafeIdentifier(s string) bool {
	if s == "" || s == "." || s == ".." || strings.Contains(s, "..") {
		return false
	}
	for _, r := range s {
		if (r >= 'a' && r <= 'z') ||
			(r >= 'A' && r <= 'Z') ||
			(r >= '0' && r <= '9') ||
			r == '-' || r == '_' || r == '.' {
			continue
		}
		return false
	}
	return true
}
