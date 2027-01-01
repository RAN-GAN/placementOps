package codinglab

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"placement-tracker/internal/codinglab/parsers"
)

func TestSessionStateTransitions(t *testing.T) {
	valid := [][2]SessionState{
		{StateCreated, StatePreflight},
		{StatePreflight, StateReady},
		{StateReady, StateRunning},
		{StateRunning, StateSubmitted},
		{StateRunning, StateExpired},
		{StateSubmitted, StateCompleted},
		{StateExpired, StateCompleted},
	}
	for _, pair := range valid {
		if err := ValidateTransition(pair[0], pair[1]); err != nil {
			t.Fatalf("expected %s -> %s valid, got %v", pair[0], pair[1], err)
		}
	}

	invalid := [][2]SessionState{
		{StateCreated, StateRunning},
		{StateCompleted, StateRunning},
		{StateSubmitted, StateRunning},
		{StateReady, StateSubmitted},
	}
	for _, pair := range invalid {
		if err := ValidateTransition(pair[0], pair[1]); err == nil {
			t.Fatalf("expected %s -> %s invalid, got nil", pair[0], pair[1])
		}
	}
}

func TestGenerateReport(t *testing.T) {
	start := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)
	submit := start.Add(18*time.Minute + 42*time.Second)
	sess := &Session{
		ID:               "cl-123456",
		ChallengeID:      "node-express-boilerplate",
		ChallengeTitle:   "Node Express Boilerplate",
		ChallengeVersion: "1.0.0",
		State:            StateSubmitted,
		DurationMinutes:  60,
		StartedAt:        &start,
		SubmittedAt:      &submit,
	}
	attempts := []*TestAttempt{
		{
			Attempt:     1,
			Passed:      8,
			Failed:      2,
			Skipped:     1,
			Total:       11,
			DurationMS:  1200,
			Regressions: []string{},
			CreatedAt:   start.Add(5 * time.Minute),
			Result: &parsers.TestResult{
				Suites: []parsers.TestSuite{
					{
						Name: "user.test.js",
						Tests: []parsers.TestCase{
							{FullName: "GET /v1/users page 2", Status: "failed"},
						},
					},
				},
			},
		},
		{
			Attempt:     2,
			Passed:      10,
			Failed:      0,
			Skipped:     1,
			Total:       11,
			DurationMS:  980,
			Regressions: []string{},
			CreatedAt:   start.Add(14 * time.Minute),
		},
	}
	patch := "diff --git a/src/middlewares/auth.js b/src/middlewares/auth.js\n--- a/src/middlewares/auth.js\n+++ b/src/middlewares/auth.js\n"
	report := GenerateReport(sess, attempts, patch, []string{"src/notes.md"})

	for _, want := range []string{
		"# Coding Lab Report — Node Express Boilerplate (1.0.0)",
		"18m 42s",
		"14m 0s (attempt #2)",
		"**PASS**",
		"| #1 | 8 | 2 | 1 | 1200ms | — |",
		"| #2 | 10 | 0 | 1 | 980ms | — |",
		"`src/middlewares/auth.js` (modified)",
		"`src/notes.md` (new/untracked)",
	} {
		if !strings.Contains(report, want) {
			t.Fatalf("expected report to contain %q, got:\n%s", want, report)
		}
	}
}

func TestReaperKillsExpiredAndAbandonedSessions(t *testing.T) {
	mgr := NewManager(ManagerConfig{
		DataDir: t.TempDir(),
	})
	defer mgr.Close()

	now := time.Now().UTC()
	oldStart := now.Add(-(MaxContainerLifetime + time.Minute))
	expired := &Session{
		ID:        "cl-expired",
		State:     StateRunning,
		StartedAt: &oldStart,
		CreatedAt: oldStart,
	}
	abandoned := &Session{
		ID:               "cl-abandoned",
		State:            StateRunning,
		StartedAt:        &now,
		CreatedAt:        now,
		activeClients:    0,
		lastClientLeftAt: now.Add(-(AbandonGracePeriod + time.Second)),
	}
	active := &Session{
		ID:            "cl-active",
		State:         StateRunning,
		StartedAt:     &now,
		CreatedAt:     now,
		activeClients: 1,
	}
	mgr.sessions[expired.ID] = expired
	mgr.sessions[abandoned.ID] = abandoned
	mgr.sessions[active.ID] = active

	mgr.reapExpiredOrAbandoned(now)

	if expired.State != StateCompleted {
		t.Fatalf("expected expired session COMPLETED, got %s", expired.State)
	}
	if abandoned.State != StateCompleted {
		t.Fatalf("expected abandoned session COMPLETED, got %s", abandoned.State)
	}
	if active.State != StateRunning {
		t.Fatalf("expected active session to stay RUNNING, got %s", active.State)
	}
}

func TestCleanupSessionArtifactsPreservesAuditTrail(t *testing.T) {
	dir := t.TempDir()
	repo := filepath.Join(dir, "repository")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "app.js"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, keep := range []string{"session.json", "events.jsonl", "final.patch", "report.md"} {
		if err := os.WriteFile(filepath.Join(dir, keep), []byte("ok"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "docker-compose.placementops.yml"), []byte("tmp"), 0o644); err != nil {
		t.Fatal(err)
	}

	cleanupSessionArtifacts(&Session{dir: dir})

	if _, err := os.Stat(repo); !os.IsNotExist(err) {
		t.Fatalf("expected repository/ deleted, err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "docker-compose.placementops.yml")); !os.IsNotExist(err) {
		t.Fatalf("expected override compose deleted, err=%v", err)
	}
	for _, keep := range []string{"session.json", "events.jsonl", "final.patch", "report.md"} {
		if _, err := os.Stat(filepath.Join(dir, keep)); err != nil {
			t.Fatalf("expected %s preserved, err=%v", keep, err)
		}
	}
}

func TestExtendSessionAndLoadDetails(t *testing.T) {
	mgr := NewManager(ManagerConfig{
		DataDir: t.TempDir(),
	})
	defer mgr.Close()

	now := time.Now().UTC()
	exp := now
	sessDir := filepath.Join(mgr.sessionsDir, "cl-ext1")
	if err := os.MkdirAll(filepath.Join(sessDir, "test-results"), 0o755); err != nil {
		t.Fatal(err)
	}
	sess := &Session{
		ID:               "cl-ext1",
		ChallengeID:      "demo",
		ChallengeTitle:   "Demo",
		ChallengeVersion: "1.0.0",
		State:            StateRunning,
		DurationMinutes:  30,
		StartedAt:        &now,
		ExpiresAt:        &exp,
		CreatedAt:        now,
		dir:              sessDir,
	}
	mgr.sessions[sess.ID] = sess

	updated, err := mgr.ExtendSession(sess.ID, 10)
	if err != nil {
		t.Fatalf("ExtendSession failed: %v", err)
	}
	if updated.ExpiresAt == nil || updated.ExpiresAt.Sub(exp) < 9*time.Minute {
		t.Fatalf("expected expires_at extended by ~10m, got %v", updated.ExpiresAt)
	}

	// Write disk fallback test result, transcript, patch, and evaluation.
	if err := os.WriteFile(filepath.Join(sessDir, "test-results", "attempt-001.json"), []byte(`{"numTotalTests":2,"numPassedTests":2,"numFailedTests":0,"success":true,"testResults":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sessDir, "final.patch"), []byte("diff --git a/a.js b/a.js\n+ok\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	sess.AppendAssistantMessage("user", "help")
	sess.AppendAssistantMessage("assistant", "trace it")
	if err := mgr.SaveSessionEvaluation(sess.ID, &CodingEvaluation{Status: "ready", Score: 88, Verdict: "Strong Solve"}); err != nil {
		t.Fatal(err)
	}

	details, err := mgr.LoadSessionDetails(sess.ID)
	if err != nil {
		t.Fatalf("LoadSessionDetails failed: %v", err)
	}
	if len(details.Attempts) != 1 || details.Attempts[0].Passed != 2 {
		t.Fatalf("expected disk fallback test attempt, got %+v", details.Attempts)
	}
	if len(details.AssistantMessages) != 2 {
		t.Fatalf("expected 2 transcript messages, got %d", len(details.AssistantMessages))
	}
	if details.Evaluation == nil || details.Evaluation.Score != 88 {
		t.Fatalf("expected evaluation score 88, got %+v", details.Evaluation)
	}
}

func TestSubmitSessionIdempotent(t *testing.T) {
	mgr := NewManager(ManagerConfig{
		DataDir: t.TempDir(),
	})
	defer mgr.Close()

	sessDir := filepath.Join(mgr.sessionsDir, "cl-idem1")
	if err := os.MkdirAll(sessDir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	sess := &Session{
		ID:               "cl-idem1",
		ChallengeTitle:   "Idem Demo",
		ChallengeVersion: "1.0.0",
		State:            StateRunning,
		DurationMinutes:  30,
		CreatedAt:        now,
		dir:              sessDir,
	}
	mgr.sessions[sess.ID] = sess

	r1, _, err := mgr.SubmitSession(nil, sess.ID, false)
	if err != nil {
		t.Fatalf("first submit failed: %v", err)
	}
	r2, _, err := mgr.SubmitSession(nil, sess.ID, false)
	if err != nil {
		t.Fatalf("second submit failed: %v", err)
	}
	if r1 != r2 {
		t.Fatalf("expected idempotent report output")
	}
}

func TestSessionResetFileAndCompileErrorSummary(t *testing.T) {
	dir := t.TempDir()
	repo := filepath.Join(dir, "repository")
	if err := os.MkdirAll(filepath.Join(repo, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(repo, "src", "App.java")
	if err := os.WriteFile(target, []byte("class App { int v = 1; }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	baseSHA, err := InitBaseline(repo)
	if err != nil {
		t.Fatalf("InitBaseline failed: %v", err)
	}
	if err := os.WriteFile(target, []byte("class App { broken syntax\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	sess := &Session{
		ID:       "cl-reset1",
		BaseSHA:  baseSHA,
		dir:      dir,
		manifest: &Manifest{HideInExplorer: []string{"src/test/**"}},
	}

	restored, err := sess.ResetFile("src/App.java")
	if err != nil {
		t.Fatalf("ResetFile failed: %v", err)
	}
	if restored != "class App { int v = 1; }\n" {
		t.Fatalf("unexpected restored content: %q", restored)
	}
	onDisk, err := os.ReadFile(target)
	if err != nil {
		t.Fatal(err)
	}
	if string(onDisk) != restored {
		t.Fatalf("expected disk content %q, got %q", restored, string(onDisk))
	}
	if _, err := sess.ResetFile("../secret"); err == nil {
		t.Fatalf("expected path traversal reset rejected")
	}
	if _, err := sess.ResetFile("src/test/HiddenTest.java"); err == nil {
		t.Fatalf("expected hidden path reset rejected")
	}

	mvnOut := `[INFO] --- compiler:3.14.1:compile (default-compile) @ tasks ---
[ERROR] COMPILATION ERROR :
[ERROR] /tmp/eval-build/src/main/java/TaskController.java:[46,47] incompatible types: TaskResponse cannot be converted to java.net.URI
[INFO] BUILD FAILURE`
	msg := summarizeTestRunError("JUnit XML", os.ErrNotExist, mvnOut, ExecResult{ExitCode: 1}, os.ErrNotExist)
	if !strings.Contains(msg, "Compilation failed") || !strings.Contains(msg, "TaskController.java:[46,47]") {
		t.Fatalf("unexpected compile error summary: %q", msg)
	}
}
