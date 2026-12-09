package defaults

import (
	"bytes"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestSeedWritesFilesAndPreservesExistingData(t *testing.T) {
	dir := t.TempDir()
	if err := Seed(dir); err != nil {
		t.Fatalf("Seed failed: %v", err)
	}

	expected := []string{
		"AGENTS.md",
		"GEMINI.md",
		"profile.example.json",
		".agents/skills/placement/SKILL.md",
		".agents/skills/placement/references/evaluation_rules.md",
		"data/applications.md",
		"data/status-log.tsv",
	}
	for _, rel := range expected {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		info, err := os.Stat(p)
		if err != nil || info.Size() == 0 {
			t.Fatalf("expected seeded file %s (err=%v)", rel, err)
		}
	}

	// Modify user data file and ensure subsequent Seed does not overwrite it.
	appPath := filepath.Join(dir, "data", "applications.md")
	custom := []byte("# Custom user data\n")
	if err := os.WriteFile(appPath, custom, 0644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	if err := Seed(dir); err != nil {
		t.Fatalf("second Seed failed: %v", err)
	}
	got, err := os.ReadFile(appPath)
	if err != nil || !bytes.Equal(got, custom) {
		t.Fatalf("expected user applications.md to be preserved, got %q", string(got))
	}
}

func TestEmbeddedFilesMatchRepoRoot(t *testing.T) {
	repoRoot := filepath.Clean(filepath.Join("..", ".."))
	if _, err := os.Stat(filepath.Join(repoRoot, "go.mod")); err != nil {
		t.Skip("repo root not found")
	}

	pairs := [][2]string{
		{"files/AGENTS.md", "AGENTS.md"},
		{"files/GEMINI.md", "GEMINI.md"},
		{"files/profile.example.json", "profile.example.json"},
		{"files/.agents/skills/placement/SKILL.md", ".agents/skills/placement/SKILL.md"},
		{"files/.agents/skills/placement/references/evaluation_rules.md", ".agents/skills/placement/references/evaluation_rules.md"},
		{"files/data/applications.example.md", "data/applications.example.md"},
		{"files/data/status-log.example.tsv", "data/status-log.example.tsv"},
	}
	for _, pair := range pairs {
		embedded, err := fs.ReadFile(filesFS, pair[0])
		if err != nil {
			t.Fatalf("ReadFile(%s): %v", pair[0], err)
		}
		repoFile, err := os.ReadFile(filepath.Join(repoRoot, filepath.FromSlash(pair[1])))
		if err != nil {
			t.Fatalf("ReadFile(repo %s): %v", pair[1], err)
		}
		if !bytes.Equal(bytes.TrimSpace(embedded), bytes.TrimSpace(repoFile)) {
			t.Fatalf("embedded %s differs from repo %s; keep them in sync", pair[0], pair[1])
		}
	}
}
