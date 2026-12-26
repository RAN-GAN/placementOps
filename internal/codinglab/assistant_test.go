package codinglab

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAssistantContextBlocksHiddenFilesAndPersistsHistory(t *testing.T) {
	dir := t.TempDir()
	repo := filepath.Join(dir, "repository")
	if err := os.MkdirAll(filepath.Join(repo, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(repo, "tests"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "src", "auth.js"), []byte("const ok = true;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "tests", "secret.test.js"), []byte("SECRET_ASSERTION"), 0o644); err != nil {
		t.Fatal(err)
	}

	wfs, err := NewWorkspaceFS(repo, []string{"tests/**"}, []string{"node_modules", ".git"})
	if err != nil {
		t.Fatal(err)
	}
	sess := &Session{
		ID:             "cl-test",
		ChallengeTitle: "Demo Challenge",
		Language:       "javascript",
		Difficulty:     "intermediate",
		dir:            dir,
		wfs:            wfs,
		manifest: &Manifest{
			Description: "SPOILER_BUG_SUMMARY",
		},
	}

	// Hidden test file and challenge bug summary must NOT be included in coach prompt.
	promptHidden := BuildAssistantContext(sess, "tests/secret.test.js", nil, "help me")
	if strings.Contains(promptHidden, "SECRET_ASSERTION") {
		t.Fatalf("hidden test file leaked into assistant prompt")
	}
	if strings.Contains(promptHidden, "SPOILER_BUG_SUMMARY") {
		t.Fatalf("challenge description leaked into assistant prompt")
	}

	// Allowed open file IS included.
	promptOpen := BuildAssistantContext(sess, "src/auth.js", nil, "I am stuck")
	if !strings.Contains(promptOpen, "const ok = true;") {
		t.Fatalf("expected active file content in prompt, got:\n%s", promptOpen)
	}

	// Persistence check.
	sess.AppendAssistantMessage("user", "I am stuck")
	sess.AppendAssistantMessage("assistant", "What status code should a forbidden request return?")
	hist := sess.AssistantHistory()
	if len(hist) != 2 || hist[0].Role != "user" || hist[1].Role != "assistant" {
		t.Fatalf("unexpected history: %+v", hist)
	}
}
