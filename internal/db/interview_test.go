package db

import (
	"path/filepath"
	"testing"
	"time"

	"placement-tracker/internal/models"
)

func TestMockInterviewLifecycleCRUD(t *testing.T) {
	dir := t.TempDir()
	database, err := Open(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer database.Close()

	repo := NewRepository(database, dir)
	p, err := repo.AddPlacement(&models.Placement{
		CompanyName: "ScaleCo",
		Role:        "SDE Intern",
		Status:      models.StatusInterview,
	}, "test")
	if err != nil {
		t.Fatalf("seed placement: %v", err)
	}

	now := time.Now().UTC().Truncate(time.Second)
	rec := &models.MockInterview{
		ID:             "iv-test-1",
		PlacementID:    &p.ID,
		CompanyName:    "ScaleCo",
		Role:           "SDE Intern",
		InterviewFocus: "System Design",
		Status:         "starting",
		StartedAt:      now,
	}
	if err := repo.CreateMockInterview(rec); err != nil {
		t.Fatalf("CreateMockInterview: %v", err)
	}

	ended := now.Add(95 * time.Second)
	turns := []models.InterviewTurn{
		{Speaker: "interviewer", Text: "Walk me through your cache eviction design.", Timestamp: 1000},
		{Speaker: "candidate", Text: "No.", Timestamp: 2000},
	}
	if err := repo.UpdateMockInterviewSession("iv-test-1", "completed", "agent_ended", &ended, 95, turns, "raw log"); err != nil {
		t.Fatalf("UpdateMockInterviewSession: %v", err)
	}
	if err := repo.UpdateMockInterviewFeedback("iv-test-1", "ready", 25, "Incomplete", "### Summary\nCandidate declined to answer."); err != nil {
		t.Fatalf("UpdateMockInterviewFeedback: %v", err)
	}

	got, err := repo.GetMockInterview("iv-test-1")
	if err != nil {
		t.Fatalf("GetMockInterview: %v", err)
	}
	if got.EndReason != "agent_ended" || got.DurationSeconds != 95 || len(got.Transcript) != 2 {
		t.Fatalf("unexpected interview record: %+v", got)
	}
	if got.FeedbackStatus != "ready" || got.OverallScore != 25 || got.Verdict != "Incomplete" {
		t.Fatalf("unexpected feedback fields: %+v", got)
	}

	list, err := repo.ListMockInterviews(&p.ID, 10)
	if err != nil || len(list) != 1 {
		t.Fatalf("expected 1 filtered interview, got %d (err=%v)", len(list), err)
	}

	if err := repo.DeleteMockInterview("iv-test-1"); err != nil {
		t.Fatalf("DeleteMockInterview: %v", err)
	}
	if _, err := repo.GetMockInterview("iv-test-1"); err == nil {
		t.Fatalf("expected error after delete")
	}
}
