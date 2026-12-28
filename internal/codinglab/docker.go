package codinglab

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

const (
	// LabelManaged marks Docker containers and networks owned by PlacementOps Coding Lab.
	LabelManaged = "placementops.managed"
	// LabelSession identifies the session ID that owns a Docker resource.
	LabelSession = "placementops.session"

	maxExecOutputBytes = 2 << 20 // 2 MiB
)

// FixStep is a single plain-English setup instruction with an optional command to copy.
type FixStep struct {
	Label          string `json:"label"`
	Command        string `json:"command,omitempty"`
	RequiresReboot bool   `json:"requires_reboot,omitempty"`
}

// Availability reports whether a container runtime and compose tool are usable.
type Availability struct {
	Available    bool      `json:"available"`
	Binary       string    `json:"binary,omitempty"`
	ComposeCmd   []string  `json:"compose_cmd,omitempty"`
	Version      string    `json:"version,omitempty"`
	Reason       string    `json:"reason,omitempty"`         // not_installed | daemon_stopped | permission_denied | compose_missing | wsl_missing | unknown
	Headline     string    `json:"headline,omitempty"`       // plain-English title
	Hint         string    `json:"hint,omitempty"`           // plain-English explanation
	CanAutoFix   bool      `json:"can_auto_fix,omitempty"`   // true when one-click Start/Fix button can handle it
	AutoFixLabel string    `json:"auto_fix_label,omitempty"` // label for the one-click button
	DownloadURL  string    `json:"download_url,omitempty"`   // direct official installer link when missing
	Steps        []FixStep `json:"steps,omitempty"`          // actionable copy-paste steps
	Error        string    `json:"error,omitempty"`          // raw technical error for expandable details
}

// SetupResult reports the outcome of a one-click Docker start or permission fix attempt.
type SetupResult struct {
	Availability   Availability `json:"docker"`
	Started        bool         `json:"started"`
	NeedsRelogin   bool         `json:"needs_relogin,omitempty"`
	Message        string       `json:"message,omitempty"`
	ActionError    string       `json:"action_error,omitempty"`
}

// Endpoint describes a host-bound loopback port for a running container service.
type Endpoint struct {
	Host          string `json:"host"`
	Port          int    `json:"port"`
	ContainerPort int    `json:"container_port"`
	HealthURL     string `json:"health_url,omitempty"`
	ExposePreview bool   `json:"expose_preview"`
}

// RunningEnv holds active compose metadata for a started session.
type RunningEnv struct {
	Project      string              `json:"project"`
	ComposeFiles []string            `json:"compose_files"`
	Endpoints    map[string]Endpoint `json:"endpoints"`
}

// ExecResult captures stdout, stderr, exit status, and duration of a non-interactive container exec.
type ExecResult struct {
	Stdout     string        `json:"stdout"`
	Stderr     string        `json:"stderr"`
	ExitCode   int           `json:"exit_code"`
	Duration   time.Duration `json:"duration"`
	TimedOut   bool          `json:"timed_out"`
}

// PTYProcess abstracts an interactive container shell PTY across platforms.
type PTYProcess interface {
	io.ReadWriteCloser
	Resize(cols, rows uint16) error
	Wait() error
	Terminate()
	IsBenignReadErr(err error) bool
}

// DockerClient wraps docker compose commands for Coding Lab sessions.
type DockerClient struct {
	Binary     string
	ComposeCmd []string
}

// NewDockerClient returns a Docker Compose client.
func NewDockerClient() *DockerClient {
	return &DockerClient{Binary: "docker", ComposeCmd: []string{"docker", "compose"}}
}

// CheckDocker probes the Docker CLI, compose plugin, and reachable Docker daemon.
func CheckDocker(ctx context.Context) Availability {
	return checkDockerForOS(ctx, runtime.GOOS)
}

func checkDockerForOS(ctx context.Context, goos string) Availability {
	if _, err := exec.LookPath("docker"); err != nil {
		return classifyDockerError(goos, "", "", false)
	}
	probeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	verOut, err := exec.CommandContext(probeCtx, "docker", "version", "--format", "{{.Server.Version}}").CombinedOutput()
	cancel()
	if err != nil {
		msg := strings.TrimSpace(string(verOut))
		if msg == "" {
			msg = err.Error()
		}
		return classifyDockerError(goos, "docker", msg, false)
	}
	compCtx, compCancel := context.WithTimeout(ctx, 5*time.Second)
	compOut, compErr := exec.CommandContext(compCtx, "docker", "compose", "version").CombinedOutput()
	compCancel()
	if compErr != nil {
		msg := strings.TrimSpace(string(compOut))
		if msg == "" {
			msg = compErr.Error()
		}
		return classifyDockerError(goos, "docker", msg, true)
	}
	return Availability{
		Available:  true,
		Binary:     "docker",
		ComposeCmd: []string{"docker", "compose"},
		Version:    strings.TrimSpace(string(verOut)),
	}
}

func classifyDockerError(goos, binary, raw string, composeMissing bool) Availability {
	if binary == "" {
		var steps []FixStep
		downloadURL := "https://www.docker.com/products/docker-desktop/"
		switch goos {
		case "darwin":
			steps = []FixStep{
				{Label: "Download Docker Desktop (or install with Homebrew)", Command: "brew install --cask docker"},
				{Label: "Open the Docker app once, accept the terms, and wait until it says it is running"},
				{Label: "Come back here and click Check again"},
			}
		case "windows":
			steps = []FixStep{
				{Label: "Install WSL2 (required by Docker Desktop on Windows)", Command: "wsl --install", RequiresReboot: true},
				{Label: "Restart your PC after WSL2 finishes installing", RequiresReboot: true},
				{Label: "Download & install Docker Desktop (or run with winget)", Command: "winget install Docker.DockerDesktop"},
				{Label: "Open Docker Desktop once and wait until it says \"Engine running\", then click Check again"},
			}
		default:
			downloadURL = "https://docs.docker.com/engine/install/"
			steps = []FixStep{
				{Label: "Install Docker Engine with Compose (Ubuntu/Debian/Fedora)", Command: "curl -fsSL https://get.docker.com | sh"},
				{Label: "Click Check again below — PlacementOps can start Docker and ask for permission automatically"},
			}
		}
		return Availability{
			Available:   false,
			Reason:      "not_installed",
			Headline:    "Docker isn't installed yet",
			Hint:        "Coding Lab runs each project inside an isolated container so you don't have to install Node, MongoDB, or fix port conflicts yourself. This is a one-time setup.",
			DownloadURL: downloadURL,
			Steps:       steps,
			Error:       "Docker CLI not found on PATH.",
		}
	}

	low := strings.ToLower(raw)
	if goos == "windows" && (strings.Contains(low, "wsl") || strings.Contains(low, "virtualization") || strings.Contains(low, "hyper-v")) {
		return Availability{
			Available:   false,
			Binary:      binary,
			Reason:      "wsl_missing",
			Headline:    "Windows needs WSL2 enabled before Docker can run",
			Hint:        "Docker Desktop on Windows uses WSL2 under the hood. Enable it once, restart your PC, and Docker will start normally.",
			DownloadURL: "https://learn.microsoft.com/en-us/windows/wsl/install",
			Steps: []FixStep{
				{Label: "Open PowerShell as Administrator and run:", Command: "wsl --install", RequiresReboot: true},
				{Label: "Restart your PC when it finishes", RequiresReboot: true},
				{Label: "Open Docker Desktop and click Check again"},
			},
			Error: raw,
		}
	}

	if composeMissing {
		var steps []FixStep
		switch goos {
		case "linux":
			steps = []FixStep{
				{Label: "Install the Docker Compose plugin (Ubuntu/Debian)", Command: "sudo apt-get update && sudo apt-get install -y docker-compose-plugin"},
				{Label: "Or on Arch Linux", Command: "sudo pacman -S docker-compose"},
				{Label: "Click Check again below"},
			}
		default:
			steps = []FixStep{
				{Label: "Update Docker Desktop to the latest version (Compose is included automatically)"},
				{Label: "Click Check again below"},
			}
		}
		return Availability{
			Available:   false,
			Binary:      binary,
			Reason:      "compose_missing",
			Headline:    "Docker Compose plugin is missing",
			Hint:        "Docker is running, but PlacementOps needs the Compose plugin to start the app and database together.",
			DownloadURL: "https://docs.docker.com/compose/install/",
			Steps:       steps,
			Error:       raw,
		}
	}

	if strings.Contains(low, "permission denied") || strings.Contains(low, "access is denied") {
		if goos == "linux" {
			_, hasPkexec := exec.LookPath("pkexec")
			return Availability{
				Available:    false,
				Binary:       binary,
				Reason:       "permission_denied",
				Headline:     "Allow PlacementOps to use Docker",
				Hint:         "Docker is installed, but your account needs one-time permission to run it. Click the button below to approve via your system password prompt.",
				CanAutoFix:   hasPkexec == nil,
				AutoFixLabel: "Grant Access & Start Docker",
				Steps: []FixStep{
					{Label: "Approve the permission request (or run in a terminal)", Command: "sudo usermod -aG docker $USER"},
					{Label: "Log out and log back in once (or restart) so the permission applies", RequiresReboot: true},
					{Label: "Click Check again below"},
				},
				Error: raw,
			}
		}
		return Availability{
			Available:    false,
			Binary:       binary,
			Reason:       "permission_denied",
			Headline:     "Docker Desktop couldn't be accessed by your account",
			Hint:         "Make sure Docker Desktop is running under your current user account, then click Check again.",
			CanAutoFix:   true,
			AutoFixLabel: "Restart Docker Desktop",
			Steps: []FixStep{
				{Label: "Close and reopen Docker Desktop under your current account"},
				{Label: "Click Check again below"},
			},
			Error: raw,
		}
	}

	if strings.Contains(low, "cannot connect") ||
		strings.Contains(low, "no such file or directory") ||
		strings.Contains(low, "connection refused") ||
		strings.Contains(low, "is the docker daemon running") ||
		strings.Contains(low, "pipe/docker_engine") ||
		strings.Contains(low, "docker.sock") {
		var steps []FixStep
		switch goos {
		case "darwin":
			steps = []FixStep{
				{Label: "Click Start Docker Desktop above — or open Docker from Applications"},
				{Label: "Wait ~15 seconds for it to finish starting"},
			}
		case "windows":
			steps = []FixStep{
				{Label: "Click Start Docker Desktop above — or launch Docker Desktop from the Start menu"},
				{Label: "Wait until Docker Desktop shows \"Engine running\""},
			}
		default:
			steps = []FixStep{
				{Label: "Click Start Docker above — or start it in a terminal", Command: "sudo systemctl start docker"},
				{Label: "Click Check again below"},
			}
		}
		return Availability{
			Available:    false,
			Binary:       binary,
			Reason:       "daemon_stopped",
			Headline:     "Docker is installed, just not running yet",
			Hint:         "PlacementOps can start Docker for you in the background.",
			CanAutoFix:   true,
			AutoFixLabel: "Start Docker",
			Steps:        steps,
			Error:        raw,
		}
	}

	return Availability{
		Available: false,
		Binary:    binary,
		Reason:    "unknown",
		Headline:  "Couldn't connect to Docker",
		Hint:      "Make sure Docker is installed and running, then click Check again.",
		Steps: []FixStep{
			{Label: "Check Docker status in your terminal", Command: "docker info"},
			{Label: "Click Check again below"},
		},
		Error: raw,
	}
}

// SetupDocker attempts a one-click start or permission fix for Docker on the current OS
// and polls until Docker becomes reachable (or reports that a logout/restart is needed).
func SetupDocker(ctx context.Context) SetupResult {
	av := CheckDocker(ctx)
	if av.Available {
		return SetupResult{Availability: av, Started: true, Message: "Docker is already running."}
	}

	switch runtime.GOOS {
	case "darwin":
		if av.Reason == "daemon_stopped" || av.Reason == "permission_denied" {
			_ = exec.Command("open", "-a", "Docker").Start()
			next := waitForDocker(ctx, 35*time.Second)
			if next.Available {
				return SetupResult{Availability: next, Started: true, Message: "Docker Desktop started and ready."}
			}
			return SetupResult{
				Availability: next,
				Message:      "Docker Desktop is still starting up. Wait a few seconds and click Check again.",
			}
		}

	case "windows":
		if av.Reason == "daemon_stopped" || av.Reason == "permission_denied" {
			exe := findWindowsDockerDesktop()
			if exe == "" {
				return SetupResult{
					Availability: av,
					ActionError:  "Could not find Docker Desktop.exe automatically. Please launch Docker Desktop from the Start menu.",
				}
			}
			_ = exec.Command(exe).Start()
			next := waitForDocker(ctx, 45*time.Second)
			if next.Available {
				return SetupResult{Availability: next, Started: true, Message: "Docker Desktop started and ready."}
			}
			return SetupResult{
				Availability: next,
				Message:      "Docker Desktop is launching. Once it shows \"Engine running\", click Check again.",
			}
		}

	case "linux":
		if av.Reason == "daemon_stopped" {
			if _, err := exec.LookPath("pkexec"); err == nil {
				if out, err := exec.CommandContext(ctx, "pkexec", "systemctl", "enable", "--now", "docker").CombinedOutput(); err != nil {
					return SetupResult{
						Availability: CheckDocker(ctx),
						ActionError:  fmt.Sprintf("Could not start Docker: %s", strings.TrimSpace(string(out))),
					}
				}
				next := waitForDocker(ctx, 15*time.Second)
				return SetupResult{
					Availability: next,
					Started:      next.Available,
					Message:      "Docker service started.",
				}
			}
		}
		if av.Reason == "permission_denied" {
			if _, err := exec.LookPath("pkexec"); err == nil {
				u, err := user.Current()
				if err != nil || !isSafeUnixUsername(u.Username) {
					return SetupResult{
						Availability: av,
						ActionError:  "Could not determine current username safely.",
					}
				}
				cmd := exec.CommandContext(ctx, "pkexec", "sh", "-c", `usermod -aG docker "$1" && systemctl enable --now docker`, "_", u.Username)
				if out, err := cmd.CombinedOutput(); err != nil {
					return SetupResult{
						Availability: av,
						ActionError:  fmt.Sprintf("Permission update cancelled or failed: %s", strings.TrimSpace(string(out))),
					}
				}
				next := waitForDocker(ctx, 5*time.Second)
				if next.Available {
					return SetupResult{Availability: next, Started: true, Message: "Docker access granted and ready!"}
				}
				return SetupResult{
					Availability: next,
					NeedsRelogin: true,
					Message:      "Access granted! Log out and log back in once (or restart your computer) so your system applies the new Docker permission.",
				}
			}
		}
	}

	return SetupResult{
		Availability: av,
		ActionError:  "Automatic setup isn't available for this issue. Follow the steps below.",
	}
}

func waitForDocker(ctx context.Context, maxWait time.Duration) Availability {
	deadline := time.Now().Add(maxWait)
	for {
		av := CheckDocker(ctx)
		if av.Available || time.Now().After(deadline) {
			return av
		}
		select {
		case <-ctx.Done():
			return av
		case <-time.After(1500 * time.Millisecond):
		}
	}
}

func findWindowsDockerDesktop() string {
	var candidates []string
	if pf := strings.TrimSpace(os.Getenv("ProgramFiles")); pf != "" {
		candidates = append(candidates, filepath.Join(pf, "Docker", "Docker", "Docker Desktop.exe"))
	}
	if lad := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); lad != "" {
		candidates = append(candidates, filepath.Join(lad, "Programs", "Docker", "Docker", "Docker Desktop.exe"))
	}
	for _, p := range candidates {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

func isSafeUnixUsername(name string) bool {
	if name == "" || len(name) > 64 {
		return false
	}
	for i, r := range name {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r == '_' {
			continue
		}
		if i > 0 && ((r >= '0' && r <= '9') || r == '-' || r == '.') {
			continue
		}
		return false
	}
	return true
}

func (d *DockerClient) composeArgs(project string, composeFiles []string, tail ...string) (string, []string) {
	base := d.ComposeCmd
	if len(base) == 0 {
		base = []string{"docker", "compose"}
	}
	args := make([]string, 0, len(base)-1+len(composeFiles)*2+2+len(tail))
	args = append(args, base[1:]...)
	if project != "" {
		args = append(args, "-p", project)
	}
	for _, f := range composeFiles {
		args = append(args, "-f", f)
	}
	args = append(args, tail...)
	return base[0], args
}

// GenerateOverride produces the docker-compose.placementops.yml overlay that isolates
// the session project, labels managed resources, binds preview ports to 127.0.0.1:0,
// and mounts the student repository without shadowing container node_modules for JS/TS apps.
func GenerateOverride(sessionID, mountSrc string, manifest Manifest) ([]byte, error) {
	wsMount := strings.TrimRight(manifest.WorkspaceMount, "/")
	wsVolumes := []string{fmt.Sprintf("%s:%s", mountSrc, wsMount)}
	if usesNodeModulesVolume(manifest.Language) {
		wsVolumes = append(wsVolumes, fmt.Sprintf("%s/node_modules", wsMount))
	}

	services := make(map[string]map[string]any, len(manifest.Services)+1)
	for name, svc := range manifest.Services {
		entry := map[string]any{
			"labels": map[string]string{
				LabelManaged: "true",
				LabelSession: sessionID,
			},
		}
		if svc.ExposePreview {
			entry["ports"] = []string{fmt.Sprintf("127.0.0.1:0:%d", svc.ContainerPort)}
		}
		if name == manifest.WorkspaceService {
			entry["volumes"] = wsVolumes
		}
		services[name] = entry
	}
	if _, ok := services[manifest.WorkspaceService]; !ok && manifest.WorkspaceService != "" {
		services[manifest.WorkspaceService] = map[string]any{
			"labels": map[string]string{
				LabelManaged: "true",
				LabelSession: sessionID,
			},
			"volumes": wsVolumes,
		}
	}

	doc := map[string]any{
		"name":     ProjectName(sessionID),
		"services": services,
		"networks": map[string]any{
			"default": map[string]any{
				"labels": map[string]string{
					LabelManaged: "true",
					LabelSession: sessionID,
				},
			},
		},
	}
	return yaml.Marshal(doc)
}

// ProjectName returns the isolated Compose project name for a session.
func ProjectName(sessionID string) string {
	return "placementops-" + strings.ToLower(strings.TrimSpace(sessionID))
}

// ExtractWorkspace ensures the challenge image is available (cached -> pull -> build),
// copies workspace source files into destDir (excluding node_modules/.git/target),
// and removes the temporary container.
func (d *DockerClient) ExtractWorkspace(ctx context.Context, composeFiles []string, project, service, workspaceMount, destDir string) error {
	_, _, err := d.ExtractWorkspaceWithMode(ctx, composeFiles, project, service, workspaceMount, destDir)
	return err
}

// ExtractWorkspaceWithMode behaves like ExtractWorkspace and also returns the resolved
// image reference and source mode ("cached", "pulled", or "built").
func (d *DockerClient) ExtractWorkspaceWithMode(ctx context.Context, composeFiles []string, project, service, workspaceMount, destDir string) (string, string, error) {
	if err := os.MkdirAll(destDir, 0o755); err != nil {
		return "", "", err
	}

	explicitImg := d.resolveServiceImage(ctx, project, composeFiles, service)
	img := explicitImg
	mode := "built"

	if explicitImg != "" && d.imageExists(ctx, explicitImg) {
		mode = "cached"
	} else if explicitImg != "" && isRemoteImageRef(explicitImg) && d.pullImage(ctx, explicitImg) {
		mode = "pulled"
	} else {
		bin, buildArgs := d.composeArgs(project, composeFiles, "build", service)
		if res, err := runCmd(ctx, "", bin, buildArgs, 10*time.Minute); err != nil {
			return img, mode, fmt.Errorf("compose build failed: %w\n%s", err, res.Stderr)
		}
		if img == "" {
			img = d.resolveServiceImage(ctx, project, composeFiles, service)
		}
	}
	if img == "" {
		img = fmt.Sprintf("%s-%s", project, service)
	}

	createRes, err := runCmd(ctx, "", d.Binary, []string{"create", img}, 60*time.Second)
	if err != nil {
		return img, mode, fmt.Errorf("create temp container (%s): %w\n%s", img, err, createRes.Stderr)
	}
	cid := strings.TrimSpace(createRes.Stdout)
	if cid == "" {
		return img, mode, fmt.Errorf("create temp container returned empty id")
	}
	defer func() {
		_, _ = runCmd(context.Background(), "", d.Binary, []string{"rm", "-f", cid}, 15*time.Second)
	}()

	srcSpec := fmt.Sprintf("%s:%s/.", cid, strings.TrimRight(workspaceMount, "/"))
	if cpRes, err := runCmd(ctx, "", d.Binary, []string{"cp", srcSpec, destDir}, 2*time.Minute); err != nil {
		return img, mode, fmt.Errorf("docker cp workspace: %w\n%s", err, cpRes.Stderr)
	}

	// Ensure host-editable workspace excludes container-only build/dependency dirs so host mounts stay lean.
	_ = os.RemoveAll(filepath.Join(destDir, "node_modules"))
	_ = os.RemoveAll(filepath.Join(destDir, ".git"))
	_ = os.RemoveAll(filepath.Join(destDir, "target"))
	return img, mode, nil
}

// Start writes docker-compose.placementops.yml in sessionDir, starts the stack,
// waits for healthchecks, and resolves dynamically assigned loopback ports.
func (d *DockerClient) Start(ctx context.Context, sessionID, sessionDir, mountSrc string, manifest Manifest) (*RunningEnv, error) {
	baseCompose := filepath.Join(manifest.Dir, manifest.ComposeFile)
	overrideBytes, err := GenerateOverride(sessionID, mountSrc, manifest)
	if err != nil {
		return nil, fmt.Errorf("generate compose override: %w", err)
	}
	overridePath := filepath.Join(sessionDir, "docker-compose.placementops.yml")
	if err := os.WriteFile(overridePath, overrideBytes, 0o600); err != nil {
		return nil, fmt.Errorf("write compose override: %w", err)
	}

	project := ProjectName(sessionID)
	composeFiles := []string{baseCompose, overridePath}
	bin, upArgs := d.composeArgs(project, composeFiles, "up", "-d", "--no-build", "--pull", "missing", "--wait", "--wait-timeout", "180")
	if res, err := runCmd(ctx, manifest.Dir, bin, upArgs, 4*time.Minute); err != nil {
		msg := strings.TrimSpace(res.Stderr + "\n" + res.Stdout)
		logBin, logArgs := d.composeArgs(project, composeFiles, "logs", "--no-color", "--tail", "40")
		if logRes, logErr := runCmd(context.Background(), manifest.Dir, logBin, logArgs, 10*time.Second); logErr == nil {
			if logs := strings.TrimSpace(logRes.Stdout + "\n" + logRes.Stderr); logs != "" {
				msg += "\n\n--- container logs (tail 40) ---\n" + logs
			}
		}
		return nil, fmt.Errorf("compose up failed: %w\n%s", err, msg)
	}

	endpoints := make(map[string]Endpoint, len(manifest.Services))
	for name, svc := range manifest.Services {
		ep := Endpoint{
			Host:          "127.0.0.1",
			ContainerPort: svc.ContainerPort,
			HealthURL:     svc.HealthURL,
			ExposePreview: svc.ExposePreview,
		}
		if svc.ExposePreview {
			bin, portArgs := d.composeArgs(project, composeFiles, "port", name, strconv.Itoa(svc.ContainerPort))
			portRes, err := runCmd(ctx, manifest.Dir, bin, portArgs, 15*time.Second)
			if err != nil {
				return nil, fmt.Errorf("compose port %s %d: %w\n%s", name, svc.ContainerPort, err, portRes.Stderr)
			}
			port, err := ParseComposePort(portRes.Stdout)
			if err != nil {
				return nil, fmt.Errorf("parse port for %s: %w", name, err)
			}
			ep.Port = port
		}
		endpoints[name] = ep
	}

	return &RunningEnv{
		Project:      project,
		ComposeFiles: composeFiles,
		Endpoints:    endpoints,
	}, nil
}

// Stop tears down a session compose project and removes its containers, networks, and anonymous volumes.
// Per-session built images (without an explicit shared `image:` tag) are also removed;
// shared challenge images (e.g. ghcr.io/ran-gan/codinglab-...) stay cached for instant future launches.
func (d *DockerClient) Stop(ctx context.Context, project string, composeFiles []string) error {
	args := []string{"down", "-v", "--remove-orphans", "--timeout", "10"}
	if !d.usesSharedBuiltImage(ctx, project, composeFiles) {
		args = append(args, "--rmi", "local")
	}
	bin, fullArgs := d.composeArgs(project, composeFiles, args...)
	if res, err := runCmd(ctx, "", bin, fullArgs, 45*time.Second); err != nil {
		return fmt.Errorf("compose down %s: %w\n%s", project, err, res.Stderr)
	}
	return nil
}

func usesNodeModulesVolume(language string) bool {
	switch strings.ToLower(strings.TrimSpace(language)) {
	case "", "javascript", "js", "typescript", "ts", "jsx", "tsx":
		return true
	default:
		return false
	}
}

func isRemoteImageRef(img string) bool {
	img = strings.TrimSpace(img)
	slash := strings.IndexByte(img, '/')
	if slash <= 0 {
		return false
	}
	registry := img[:slash]
	return strings.Contains(registry, ".") || strings.Contains(registry, ":")
}

func parseServiceImageFromConfig(raw []byte, service string) string {
	var cfg struct {
		Services map[string]struct {
			Image string `json:"image"`
		} `json:"services"`
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return ""
	}
	if svc, ok := cfg.Services[service]; ok {
		return strings.TrimSpace(svc.Image)
	}
	return ""
}

func parseUsesSharedBuiltImage(raw []byte) bool {
	var cfg struct {
		Services map[string]struct {
			Image string          `json:"image"`
			Build json.RawMessage `json:"build"`
		} `json:"services"`
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return false
	}
	hasBuild := false
	for _, svc := range cfg.Services {
		if len(svc.Build) > 0 && string(svc.Build) != "null" {
			hasBuild = true
			if strings.TrimSpace(svc.Image) == "" {
				return false
			}
		}
	}
	return hasBuild
}

func (d *DockerClient) resolveServiceImage(ctx context.Context, project string, composeFiles []string, service string) string {
	bin, imgArgs := d.composeArgs(project, composeFiles, "config", "--format", "json")
	cfgRes, err := runCmd(ctx, "", bin, imgArgs, 30*time.Second)
	if err != nil {
		return ""
	}
	return parseServiceImageFromConfig([]byte(cfgRes.Stdout), service)
}

func (d *DockerClient) usesSharedBuiltImage(ctx context.Context, project string, composeFiles []string) bool {
	bin, imgArgs := d.composeArgs(project, composeFiles, "config", "--format", "json")
	cfgRes, err := runCmd(ctx, "", bin, imgArgs, 15*time.Second)
	if err != nil {
		return false
	}
	return parseUsesSharedBuiltImage([]byte(cfgRes.Stdout))
}

func (d *DockerClient) imageExists(ctx context.Context, img string) bool {
	_, err := runCmd(ctx, "", d.Binary, []string{"image", "inspect", img}, 10*time.Second)
	return err == nil
}

func (d *DockerClient) pullImage(ctx context.Context, img string) bool {
	_, err := runCmd(ctx, "", d.Binary, []string{"pull", img}, 5*time.Minute)
	return err == nil
}

// SweepOrphans removes PlacementOps-labeled containers and networks whose session ID is not active.
func (d *DockerClient) SweepOrphans(ctx context.Context, activeSessionIDs map[string]bool) error {
	if activeSessionIDs == nil {
		activeSessionIDs = map[string]bool{}
	}
	// Containers
	res, err := runCmd(ctx, "", d.Binary, []string{
		"ps", "-a",
		"--filter", "label=" + LabelManaged + "=true",
		"--format", "{{.ID}}\t{{.Label \"" + LabelSession + "\"}}",
	}, 15*time.Second)
	if err == nil {
		for _, line := range strings.Split(res.Stdout, "\n") {
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			parts := strings.SplitN(line, "\t", 2)
			cid := strings.TrimSpace(parts[0])
			sid := ""
			if len(parts) > 1 {
				sid = strings.TrimSpace(parts[1])
			}
			if cid == "" {
				continue
			}
			expired := false
			if insp, ierr := runCmd(ctx, "", d.Binary, []string{"inspect", "--format", "{{.Created}}", cid}, 5*time.Second); ierr == nil {
				if created, perr := time.Parse(time.RFC3339Nano, strings.TrimSpace(insp.Stdout)); perr == nil {
					if time.Since(created) >= MaxContainerLifetime {
						expired = true
					}
				}
			}
			if !activeSessionIDs[sid] || expired {
				_, _ = runCmd(ctx, "", d.Binary, []string{"rm", "-f", "-v", cid}, 15*time.Second)
			}
		}
	}

	// Networks
	nres, err := runCmd(ctx, "", d.Binary, []string{
		"network", "ls",
		"--filter", "label=" + LabelManaged + "=true",
		"--format", "{{.ID}}\t{{.Label \"" + LabelSession + "\"}}",
	}, 15*time.Second)
	if err == nil {
		for _, line := range strings.Split(nres.Stdout, "\n") {
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			parts := strings.SplitN(line, "\t", 2)
			nid := strings.TrimSpace(parts[0])
			sid := ""
			if len(parts) > 1 {
				sid = strings.TrimSpace(parts[1])
			}
			if nid != "" && !activeSessionIDs[sid] {
				_, _ = runCmd(ctx, "", d.Binary, []string{"network", "rm", nid}, 15*time.Second)
			}
		}
	}

	// Per-session locally built images (placementops-cl-<id>-*) whose session is no longer active.
	ires, err := runCmd(ctx, "", d.Binary, []string{
		"images",
		"--format", "{{.Repository}}:{{.Tag}}",
	}, 15*time.Second)
	if err == nil {
		for _, line := range strings.Split(ires.Stdout, "\n") {
			ref := strings.TrimSpace(line)
			if !strings.HasPrefix(ref, "placementops-cl-") {
				continue
			}
			active := false
			for sid := range activeSessionIDs {
				if strings.HasPrefix(ref, ProjectName(sid)+"-") {
					active = true
					break
				}
			}
			if !active {
				_, _ = runCmd(ctx, "", d.Binary, []string{"image", "rm", "-f", ref}, 15*time.Second)
			}
		}
	}
	return nil
}

// Exec runs a non-interactive command inside a compose service container as the given user.
func (d *DockerClient) Exec(ctx context.Context, project string, composeFiles []string, service, user string, cmd []string, timeout time.Duration) (ExecResult, error) {
	tail := []string{"exec", "-T"}
	if strings.TrimSpace(user) != "" {
		tail = append(tail, "--user", strings.TrimSpace(user))
	}
	tail = append(tail, service)
	tail = append(tail, cmd...)
	bin, args := d.composeArgs(project, composeFiles, tail...)
	return runCmd(ctx, "", bin, args, timeout)
}

// StartPTY opens an interactive shell PTY inside the container using docker compose exec.
func (d *DockerClient) StartPTY(ctx context.Context, project string, composeFiles []string, service, user, shell string, cols, rows uint16) (PTYProcess, error) {
	if strings.TrimSpace(shell) == "" {
		shell = "sh"
	}
	tail := []string{"exec"}
	if strings.TrimSpace(user) != "" {
		tail = append(tail, "--user", strings.TrimSpace(user))
	}
	tail = append(tail, service, shell)
	bin, args := d.composeArgs(project, composeFiles, tail...)
	return startContainerPTY(ctx, bin, cols, rows, args...)
}

// StreamLogs starts `docker compose logs -f --no-color --tail <tail> <service>` and streams combined output.
// Cancel ctx or Close the returned ReadCloser to stop streaming.
func (d *DockerClient) StreamLogs(ctx context.Context, project string, composeFiles []string, service string, tail int) (io.ReadCloser, error) {
	if tail <= 0 {
		tail = 200
	}
	argsTail := []string{"logs", "-f", "--no-color", "--tail", strconv.Itoa(tail), service}
	bin, args := d.composeArgs(project, composeFiles, argsTail...)
	cmd := exec.CommandContext(ctx, bin, args...)
	pr, pw := io.Pipe()
	cmd.Stdout = pw
	cmd.Stderr = pw
	if err := cmd.Start(); err != nil {
		_ = pr.Close()
		_ = pw.Close()
		return nil, fmt.Errorf("start compose logs for %s: %w", service, err)
	}
	go func() {
		err := cmd.Wait()
		_ = pw.CloseWithError(err)
	}()
	return pr, nil
}

// RestartService restarts a single service inside the session compose stack.
func (d *DockerClient) RestartService(ctx context.Context, project string, composeFiles []string, service string) error {
	bin, args := d.composeArgs(project, composeFiles, "restart", service)
	if res, err := runCmd(ctx, "", bin, args, 60*time.Second); err != nil {
		return fmt.Errorf("restart %s failed: %w\n%s", service, err, res.Stderr)
	}
	return nil
}

// ResolvePort queries the current host port mapped to a container port via `docker compose port`.
func (d *DockerClient) ResolvePort(ctx context.Context, project string, composeFiles []string, service string, containerPort int) (int, error) {
	bin, portArgs := d.composeArgs(project, composeFiles, "port", service, strconv.Itoa(containerPort))
	portRes, err := runCmd(ctx, "", bin, portArgs, 15*time.Second)
	if err != nil {
		return 0, fmt.Errorf("compose port %s %d: %w\n%s", service, containerPort, err, portRes.Stderr)
	}
	return ParseComposePort(portRes.Stdout)
}

// WaitForPort polls 127.0.0.1:<port> until a TCP connection succeeds or timeout expires.
func WaitForPort(ctx context.Context, port int, timeout time.Duration) error {
	if port <= 0 {
		return fmt.Errorf("invalid port %d", port)
	}
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	deadline := time.Now().Add(timeout)
	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	for {
		conn, err := net.DialTimeout("tcp", addr, 750*time.Millisecond)
		if err == nil {
			_ = conn.Close()
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("timed out waiting for preview port %d", port)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(500 * time.Millisecond):
		}
	}
}

// ParseComposePort extracts the host port number from `docker compose port` output.
// Handles "127.0.0.1:49321", "0.0.0.0:49321", and "[::]:49321".
func ParseComposePort(output string) (int, error) {
	for _, rawLine := range strings.Split(strings.TrimSpace(output), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		_, portStr, err := net.SplitHostPort(line)
		if err != nil {
			// Fallback if output is a bare port or unbracketed IPv6.
			if idx := strings.LastIndex(line, ":"); idx >= 0 {
				portStr = line[idx+1:]
			} else {
				continue
			}
		}
		p, err := strconv.Atoi(strings.TrimSpace(portStr))
		if err != nil || p < 1 || p > 65535 {
			return 0, fmt.Errorf("invalid port %q in %q", portStr, line)
		}
		return p, nil
	}
	return 0, fmt.Errorf("no port found in compose output %q", output)
}

type limitedBuffer struct {
	buf   bytes.Buffer
	limit int
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	origLen := len(p)
	if l.limit > 0 && l.buf.Len() < l.limit {
		rem := l.limit - l.buf.Len()
		if len(p) > rem {
			p = p[:rem]
		}
		_, _ = l.buf.Write(p)
	}
	return origLen, nil
}

func (l *limitedBuffer) String() string {
	return l.buf.String()
}

func runCmd(ctx context.Context, dir, bin string, args []string, timeout time.Duration) (ExecResult, error) {
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	start := time.Now()
	cmd := exec.CommandContext(runCtx, bin, args...)
	if dir != "" {
		cmd.Dir = dir
	}
	stdout := &limitedBuffer{limit: maxExecOutputBytes}
	stderr := &limitedBuffer{limit: maxExecOutputBytes}
	cmd.Stdout = stdout
	cmd.Stderr = stderr

	err := cmd.Run()
	res := ExecResult{
		Stdout:   stdout.String(),
		Stderr:   stderr.String(),
		Duration: time.Since(start),
	}
	if runCtx.Err() == context.DeadlineExceeded {
		res.TimedOut = true
		res.ExitCode = -1
		return res, fmt.Errorf("command timed out after %s", timeout)
	}
	if err != nil {
		if ee, ok := err.(*exec.ExitError); ok {
			res.ExitCode = ee.ExitCode()
		} else {
			res.ExitCode = -1
		}
		return res, err
	}
	return res, nil
}
