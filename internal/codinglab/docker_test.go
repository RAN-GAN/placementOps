package codinglab

import (
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestGenerateOverride(t *testing.T) {
	m := Manifest{
		ID:               "node-express-boilerplate",
		Version:          "1.0.0",
		WorkspaceService: "app",
		WorkspaceMount:   "/workspace",
		Services: map[string]Service{
			"app":     {ContainerPort: 3000, ExposePreview: true},
			"mongodb": {ContainerPort: 27017, ExposePreview: false},
		},
	}

	raw, err := GenerateOverride("sess123", "/tmp/repo", m)
	if err != nil {
		t.Fatalf("GenerateOverride failed: %v", err)
	}
	text := string(raw)
	for _, want := range []string{
		"name: placementops-sess123",
		"127.0.0.1:0:3000",
		"/tmp/repo:/workspace",
		"/workspace/node_modules",
		LabelManaged + ": \"true\"",
		LabelSession + ": sess123",
	} {
		if !strings.Contains(text, want) {
			t.Fatalf("expected override YAML to contain %q, got:\n%s", want, text)
		}
	}

	var parsed map[string]any
	if err := yaml.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("override YAML invalid: %v", err)
	}
	services := parsed["services"].(map[string]any)
	mongo := services["mongodb"].(map[string]any)
	if _, hasPorts := mongo["ports"]; hasPorts {
		t.Fatalf("expected mongodb not to expose host ports, got %+v", mongo)
	}
}

func TestParseComposePort(t *testing.T) {
	cases := []struct {
		in   string
		want int
	}{
		{"127.0.0.1:49321\n", 49321},
		{"0.0.0.0:49321\n", 49321},
		{"[::]:49321\n", 49321},
		{"0.0.0.0:50001\n[::]:50001\n", 50001},
	}
	for _, tc := range cases {
		got, err := ParseComposePort(tc.in)
		if err != nil || got != tc.want {
			t.Fatalf("ParseComposePort(%q) = (%d, %v), want %d", tc.in, got, err, tc.want)
		}
	}
	if _, err := ParseComposePort("not-a-port"); err == nil {
		t.Fatalf("expected error on invalid port output")
	}
}

func TestClassifyDockerError(t *testing.T) {
	notInstalled := classifyDockerError("darwin", "", "", false)
	if notInstalled.Reason != "not_installed" || notInstalled.DownloadURL == "" || len(notInstalled.Steps) == 0 {
		t.Fatalf("unexpected not_installed classification: %+v", notInstalled)
	}

	winMissing := classifyDockerError("windows", "", "", false)
	if winMissing.Reason != "not_installed" || !winMissing.Steps[0].RequiresReboot || !strings.Contains(winMissing.Steps[0].Command, "wsl --install") {
		t.Fatalf("unexpected windows not_installed classification: %+v", winMissing)
	}

	wslMissing := classifyDockerError("windows", "docker", "WSL 2 installation is incomplete", false)
	if wslMissing.Reason != "wsl_missing" || !wslMissing.Steps[0].RequiresReboot {
		t.Fatalf("unexpected wsl_missing classification: %+v", wslMissing)
	}

	perm := classifyDockerError("linux", "docker", "permission denied while trying to connect to the docker API at unix:///var/run/docker.sock", false)
	if perm.Reason != "permission_denied" || !strings.Contains(perm.Steps[0].Command, "usermod -aG docker") {
		t.Fatalf("unexpected permission_denied classification: %+v", perm)
	}

	stopped := classifyDockerError("linux", "docker", "failed to connect to the docker API at unix:///var/run/docker.sock: no such file or directory", false)
	if stopped.Reason != "daemon_stopped" || !stopped.CanAutoFix || !strings.Contains(stopped.Steps[0].Command, "systemctl start docker") {
		t.Fatalf("unexpected daemon_stopped classification: %+v", stopped)
	}

	compose := classifyDockerError("linux", "docker", "docker: 'compose' is not a docker command.", true)
	if compose.Reason != "compose_missing" {
		t.Fatalf("unexpected compose_missing classification: %+v", compose)
	}
}

func TestIsSafeUnixUsername(t *testing.T) {
	for _, ok := range []string{"alice", "bob_1", "user-name", "john.doe"} {
		if !isSafeUnixUsername(ok) {
			t.Fatalf("expected %q to be valid", ok)
		}
	}
	for _, bad := range []string{"", "a;rm -rf /", "-flag", "user name", "a$b"} {
		if isSafeUnixUsername(bad) {
			t.Fatalf("expected %q to be rejected", bad)
		}
	}
}

func TestGenerateOverrideSkipsNodeModulesForJava(t *testing.T) {
	m := Manifest{
		ID:               "spring-boot-tasks",
		Version:          "1.0.0",
		Language:         "java",
		WorkspaceService: "app",
		WorkspaceMount:   "/workspace",
		Services: map[string]Service{
			"app": {ContainerPort: 8080, ExposePreview: true},
		},
	}

	raw, err := GenerateOverride("sess-java", "/tmp/java-repo", m)
	if err != nil {
		t.Fatalf("GenerateOverride failed: %v", err)
	}
	text := string(raw)
	if strings.Contains(text, "node_modules") {
		t.Fatalf("did not expect node_modules volume for java manifest, got:\n%s", text)
	}
	if !strings.Contains(text, "/tmp/java-repo:/workspace") {
		t.Fatalf("expected workspace bind mount, got:\n%s", text)
	}
}

func TestImageHelpers(t *testing.T) {
	for _, remote := range []string{
		"ghcr.io/ran-gan/codinglab-spring-boot-tasks:1.0.0",
		"localhost:5000/app:1.0.0",
	} {
		if !isRemoteImageRef(remote) {
			t.Fatalf("expected %q to be recognized as remote image ref", remote)
		}
	}
	for _, local := range []string{"", "placementops/app:1.0.0", "placementops-cl-123-app", "ubuntu:24.04"} {
		if isRemoteImageRef(local) {
			t.Fatalf("expected %q NOT to be recognized as remote image ref", local)
		}
	}

	sharedCfg := []byte(`{"services":{"app":{"image":"ghcr.io/ran-gan/codinglab-spring-boot-tasks:1.0.0","build":{"context":"."}}}}`)
	if !parseUsesSharedBuiltImage(sharedCfg) {
		t.Fatalf("expected shared built image to return true")
	}
	if got := parseServiceImageFromConfig(sharedCfg, "app"); got != "ghcr.io/ran-gan/codinglab-spring-boot-tasks:1.0.0" {
		t.Fatalf("unexpected parsed image: %q", got)
	}

	anonCfg := []byte(`{"services":{"app":{"build":{"context":"."}}}}`)
	if parseUsesSharedBuiltImage(anonCfg) {
		t.Fatalf("expected anonymous built image to return false")
	}

	dbOnlyCfg := []byte(`{"services":{"db":{"image":"postgres:16-alpine"}}}`)
	if parseUsesSharedBuiltImage(dbOnlyCfg) {
		t.Fatalf("expected non-built service to return false")
	}
}
