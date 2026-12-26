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
