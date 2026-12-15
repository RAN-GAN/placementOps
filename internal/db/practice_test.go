package db

import (
	"path/filepath"
	"testing"

	"placement-tracker/internal/models"
)

func TestPracticeSessionCRUDAndStats(t *testing.T) {
	dir := t.TempDir()
	database, err := Open(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer database.Close()

	repo := NewRepository(database, dir)
	p, err := repo.AddPlacement(&models.Placement{
		CompanyName: "Acme",
		Role:        "Backend Engineer",
		Status:      models.StatusApplied,
	}, "test")
	if err != nil {
		t.Fatalf("seed placement: %v", err)
	}

	sess := &models.PracticeSession{
		ID:             "pr-test-1",
		ModuleID:       models.ModuleCommunication,
		ActivityType:   "voice_conversation",
		Mode:           "voice",
		PlacementID:    &p.ID,
		VoiceSessionID: "iv-linked-1",
		Topic:          "Introducing your flagship backend project",
		Difficulty:     "standard",
		Status:         "active",
		FeedbackStatus: "pending",
	}
	if err := repo.CreatePracticeSession(sess); err != nil {
		t.Fatalf("CreatePracticeSession: %v", err)
	}

	turns := []models.PracticeTurn{
		{Seq: 1, Speaker: "coach", Label: "Coach", Text: "Walk me through your architecture.", Timestamp: 1000},
		{Seq: 2, Speaker: "candidate", Label: "You", Text: "I built a Go HTTP service with SQLite WAL.", Timestamp: 2000},
	}
	metrics := &models.TranscriptMetrics{
		CandidateTurns: 1,
		TotalWords:     9,
		AvgWordsTurn:   9,
		FillerCount:    0,
	}
	if err := repo.UpdatePracticeSessionTurns("pr-test-1", "completed", 120, turns, metrics); err != nil {
		t.Fatalf("UpdatePracticeSessionTurns: %v", err)
	}

	subscores := []models.PracticeSubscore{
		{Criterion: "Clarity", Score: 88, Note: "Concise explanation."},
		{Criterion: "Fluency", Score: 84, Note: "Steady pacing."},
	}
	if err := repo.UpdatePracticeEvaluation("pr-test-1", "completed", "ready", 86, subscores, "Strong", "### Overall\nGood job.", ""); err != nil {
		t.Fatalf("UpdatePracticeEvaluation: %v", err)
	}

	got, err := repo.GetPracticeSession("pr-test-1")
	if err != nil {
		t.Fatalf("GetPracticeSession: %v", err)
	}
	if got.OverallScore != 86 || len(got.Subscores) != 2 || len(got.Turns) != 2 || got.Metrics == nil {
		t.Fatalf("unexpected practice session: %+v", got)
	}

	byVoice, err := repo.GetPracticeSessionByVoiceID("iv-linked-1")
	if err != nil || byVoice.ID != "pr-test-1" {
		t.Fatalf("GetPracticeSessionByVoiceID failed: %v %+v", err, byVoice)
	}

	stats, err := repo.GetPracticeModuleStats()
	if err != nil {
		t.Fatalf("GetPracticeModuleStats: %v", err)
	}
	commStats := stats[models.ModuleCommunication]
	if commStats.TotalSessions != 1 || commStats.AvgScore != 86 || commStats.BestScore != 86 || commStats.LatestScore != 86 {
		t.Fatalf("unexpected stats: %+v", commStats)
	}

	list, err := repo.ListPracticeSessions(string(models.ModuleCommunication), &p.ID, 10)
	if err != nil || len(list) != 1 {
		t.Fatalf("expected 1 filtered session, got %d (err=%v)", len(list), err)
	}

	// Verify ListRecentPracticeTopics deduplicates and excludes empty topics.
	_ = repo.CreatePracticeSession(&models.PracticeSession{
		ID:             "pr-test-2",
		ModuleID:       models.ModuleCommunication,
		ActivityType:   "voice_conversation",
		Mode:           "voice",
		Topic:          "Introducing your flagship backend project",
		Status:         "active",
		FeedbackStatus: "pending",
	})
	_ = repo.CreatePracticeSession(&models.PracticeSession{
		ID:             "pr-test-3",
		ModuleID:       models.ModuleCommunication,
		ActivityType:   "technical_clarity",
		Mode:           "voice",
		Topic:          "Explaining distributed locking trade-offs",
		Status:         "active",
		FeedbackStatus: "pending",
	})
	recentTopics, err := repo.ListRecentPracticeTopics(models.ModuleCommunication, 10)
	if err != nil {
		t.Fatalf("ListRecentPracticeTopics: %v", err)
	}
	if len(recentTopics) != 2 {
		t.Fatalf("expected 2 deduplicated recent topics, got %d: %v", len(recentTopics), recentTopics)
	}

	if err := repo.DeletePracticeSession("pr-test-1"); err != nil {
		t.Fatalf("DeletePracticeSession: %v", err)
	}
	if _, err := repo.GetPracticeSession("pr-test-1"); err == nil {
		t.Fatalf("expected error after delete")
	}
}
