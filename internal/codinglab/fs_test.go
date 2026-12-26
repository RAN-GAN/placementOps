package codinglab

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWorkspaceFSSecurityAndCRUD(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	secretFile := filepath.Join(outside, "secret.txt")
	if err := os.WriteFile(secretFile, []byte("top-secret"), 0o644); err != nil {
		t.Fatal(err)
	}

	wfs, err := NewWorkspaceFS(root, []string{"tests/**", "**/*.test.js", "**/*.spec.js"}, []string{"node_modules", ".git"})
	if err != nil {
		t.Fatal(err)
	}

	// Write & read normal file
	if err := wfs.Write("src/index.js", "console.log('hi');\n"); err != nil {
		t.Fatalf("write failed: %v", err)
	}
	got, err := wfs.Read("src/index.js")
	if err != nil || !strings.Contains(got, "hi") {
		t.Fatalf("read failed: got=%q err=%v", got, err)
	}

	// Hidden files & dirs must be blocked and absent from tree
	if err := os.MkdirAll(filepath.Join(root, "tests"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "tests", "auth.test.js"), []byte("test()"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "src", "foo.test.js"), []byte("test()"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "node_modules", "pkg"), 0o755); err != nil {
		t.Fatal(err)
	}

	for _, blocked := range []string{"../etc/passwd", "/etc/passwd", "tests/auth.test.js", "src/foo.test.js", "node_modules/pkg/index.js", ".git/config"} {
		if _, err := wfs.Read(blocked); !errors.Is(err, ErrPathForbidden) {
			t.Fatalf("expected ErrPathForbidden reading %q, got %v", blocked, err)
		}
		if err := wfs.Write(blocked, "x"); !errors.Is(err, ErrPathForbidden) {
			t.Fatalf("expected ErrPathForbidden writing %q, got %v", blocked, err)
		}
	}

	// Symlink escape must be blocked
	linkPath := filepath.Join(root, "escape.txt")
	if err := os.Symlink(secretFile, linkPath); err != nil {
		t.Fatal(err)
	}
	if _, err := wfs.Read("escape.txt"); !errors.Is(err, ErrPathForbidden) {
		t.Fatalf("expected ErrPathForbidden on symlink escape, got %v", err)
	}

	// Tree must only show src/index.js (no tests/, foo.test.js, node_modules/, or escaping symlink)
	tree, err := wfs.Tree()
	if err != nil {
		t.Fatal(err)
	}
	if len(tree) != 1 || tree[0].Name != "src" {
		t.Fatalf("unexpected tree root: %+v", tree)
	}
	if len(tree[0].Children) != 1 || tree[0].Children[0].Name != "index.js" {
		t.Fatalf("unexpected src children: %+v", tree[0].Children)
	}

	// Rename & delete
	if err := wfs.Rename("src/index.js", "src/app.js"); err != nil {
		t.Fatalf("rename failed: %v", err)
	}
	if err := wfs.Mkdir("src/utils"); err != nil {
		t.Fatalf("mkdir failed: %v", err)
	}
	if err := wfs.Delete("src/app.js"); err != nil {
		t.Fatalf("delete failed: %v", err)
	}
}

func TestGitDiffSurvivesCandidateCommit(t *testing.T) {
	dir := t.TempDir()
	filePath := filepath.Join(dir, "app.js")
	if err := os.WriteFile(filePath, []byte("const x = 1;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	baseSHA, err := InitBaseline(dir)
	if err != nil {
		t.Fatalf("InitBaseline failed: %v", err)
	}

	// Candidate modifies file AND commits inside repository/.
	if err := os.WriteFile(filePath, []byte("const x = 2;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := runGit(dir, "add", "app.js"); err != nil {
		t.Fatal(err)
	}
	if err := runGit(dir, "commit", "-m", "candidate commit"); err != nil {
		t.Fatal(err)
	}
	// Candidate also adds an untracked file.
	if err := os.WriteFile(filepath.Join(dir, "helper.js"), []byte("module.exports = {};\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	patch, untracked, err := CollectPatch(dir, baseSHA)
	if err != nil {
		t.Fatalf("CollectPatch failed: %v", err)
	}
	if !strings.Contains(patch, "-const x = 1;") || !strings.Contains(patch, "+const x = 2;") {
		t.Fatalf("expected diff against baseline even after commit, got:\n%s", patch)
	}
	if len(untracked) != 1 || untracked[0] != "helper.js" {
		t.Fatalf("expected untracked helper.js, got %+v", untracked)
	}
}
