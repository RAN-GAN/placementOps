package codinglab

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseManifestValid(t *testing.T) {
	raw := `
id: node-express-boilerplate
title: Node Express Boilerplate
version: 1.0.0
language: javascript
difficulty: intermediate
compose_file: docker-compose.yml
workspace_service: app
workspace_mount: /workspace
services:
  app:
    container_port: 3000
    health_url: http://127.0.0.1:3000/v1/docs/
    expose_preview: true
  mongodb:
    container_port: 27017
    expose_preview: false
hide_in_explorer:
  - "tests/**"
ignore_paths:
  - node_modules
test_runner:
  command: ["npx", "jest", "--json"]
  report_path: /tmp/placementops-test.json
`
	m, err := ParseManifest([]byte(raw))
	if err != nil {
		t.Fatalf("expected valid manifest, got error: %v", err)
	}
	if m.DurationMinutes != 60 {
		t.Fatalf("expected default duration_minutes=60, got %d", m.DurationMinutes)
	}
	if m.TestRunner.TimeoutSeconds != 120 {
		t.Fatalf("expected default timeout_seconds=120, got %d", m.TestRunner.TimeoutSeconds)
	}
	if m.TestRunner.User != "tester" {
		t.Fatalf("expected default user=tester, got %q", m.TestRunner.User)
	}
	if m.TestRunner.Format != "jest-json" {
		t.Fatalf("expected default format=jest-json, got %q", m.TestRunner.Format)
	}
}

func TestParseManifestRejectsInvalid(t *testing.T) {
	cases := []struct {
		name string
		yaml string
		want string
	}{
		{
			name: "missing id",
			yaml: "version: 1.0.0\ncompose_file: docker-compose.yml\nworkspace_service: app\nworkspace_mount: /workspace\ntest_runner:\n  command: [npm, test]\n",
			want: "id",
		},
		{
			name: "compose path traversal",
			yaml: "id: foo\nversion: 1.0.0\ncompose_file: ../evil.yml\nworkspace_service: app\nworkspace_mount: /workspace\ntest_runner:\n  command: [npm, test]\n",
			want: "compose_file",
		},
		{
			name: "compose absolute path",
			yaml: "id: foo\nversion: 1.0.0\ncompose_file: /etc/docker-compose.yml\nworkspace_service: app\nworkspace_mount: /workspace\ntest_runner:\n  command: [npm, test]\n",
			want: "compose_file",
		},
		{
			name: "report path traversal",
			yaml: "id: foo\nversion: 1.0.0\ncompose_file: docker-compose.yml\nworkspace_service: app\nworkspace_mount: /workspace\ntest_runner:\n  command: [npm, test]\n  report_path: ../../out.json\n",
			want: "report_path",
		},
		{
			name: "report path outside tmp/workspace",
			yaml: "id: foo\nversion: 1.0.0\ncompose_file: docker-compose.yml\nworkspace_service: app\nworkspace_mount: /workspace\ntest_runner:\n  command: [npm, test]\n  report_path: /etc/passwd\n",
			want: "report_path",
		},
		{
			name: "port out of range",
			yaml: "id: foo\nversion: 1.0.0\ncompose_file: docker-compose.yml\nworkspace_service: app\nworkspace_mount: /workspace\nservices:\n  app:\n    container_port: 70000\ntest_runner:\n  command: [npm, test]\n",
			want: "container_port",
		},
		{
			name: "missing command",
			yaml: "id: foo\nversion: 1.0.0\ncompose_file: docker-compose.yml\nworkspace_service: app\nworkspace_mount: /workspace\ntest_runner:\n  format: jest-json\n",
			want: "test_runner.command",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseManifest([]byte(tc.yaml))
			if err == nil {
				t.Fatalf("expected error containing %q, got nil", tc.want)
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected error containing %q, got %v", tc.want, err)
			}
		})
	}
}

func TestRegistryListAndDuplicate(t *testing.T) {
	root := t.TempDir()
	writeChallenge := func(dir, id, ver string) {
		t.Helper()
		full := filepath.Join(root, dir)
		if err := os.MkdirAll(full, 0o755); err != nil {
			t.Fatal(err)
		}
		data := "id: " + id + "\nversion: " + ver + "\ncompose_file: docker-compose.yml\nworkspace_service: app\nworkspace_mount: /workspace\ntest_runner:\n  command: [npm, test]\n"
		if err := os.WriteFile(filepath.Join(full, "challenge.yaml"), []byte(data), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	writeChallenge("demo/1.0.0", "demo", "1.0.0")
	reg := NewRegistry(root)
	list, err := reg.List()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(list) != 1 || list[0].ID != "demo" {
		t.Fatalf("unexpected list: %+v", list)
	}

	// Duplicate same id+version under another directory in the same root must fail.
	writeChallenge("demo-copy/1.0.0", "demo", "1.0.0")
	if _, err := reg.List(); err == nil || !strings.Contains(err.Error(), "duplicate challenge") {
		t.Fatalf("expected duplicate challenge error, got %v", err)
	}
}
