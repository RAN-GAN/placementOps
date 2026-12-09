package defaults

import (
	"embed"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

//go:embed all:files
var filesFS embed.FS

// Seed ensures default agent instructions, skills, and starter tracker files
// exist in rootDir without overwriting user data or source-checkout files.
func Seed(rootDir string) error {
	if _, err := os.Stat(filepath.Join(rootDir, "go.mod")); err == nil {
		// Inside a source checkout: keep working tree files untouched.
		return nil
	}

	// Managed files refreshed on startup so agy sees up-to-date skill rules.
	managed := []string{
		"AGENTS.md",
		"GEMINI.md",
		".agents/skills/placement/SKILL.md",
		".agents/skills/placement/references/evaluation_rules.md",
	}
	for _, rel := range managed {
		if err := copyEmbeddedFile("files/"+rel, filepath.Join(rootDir, filepath.FromSlash(rel)), true); err != nil {
			return err
		}
	}

	// Create-if-missing starter files.
	starter := [][2]string{
		{"files/profile.example.json", "profile.example.json"},
		{"files/data/applications.example.md", "data/applications.md"},
		{"files/data/status-log.example.tsv", "data/status-log.tsv"},
	}
	for _, pair := range starter {
		if err := copyEmbeddedFile(pair[0], filepath.Join(rootDir, filepath.FromSlash(pair[1])), false); err != nil {
			return err
		}
	}
	return nil
}

func copyEmbeddedFile(embedPath, destPath string, overwrite bool) error {
	if !overwrite {
		if _, err := os.Stat(destPath); err == nil {
			return nil
		}
	}
	data, err := fs.ReadFile(filesFS, embedPath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(destPath), 0755); err != nil {
		return err
	}
	if existing, err := os.ReadFile(destPath); err == nil && strings.TrimSpace(string(existing)) == strings.TrimSpace(string(data)) {
		return nil
	}
	return os.WriteFile(destPath, data, 0644)
}
