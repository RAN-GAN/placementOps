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
	if err := repo.UpdateMockInterviewWorkspace("iv-test-1", "func twoSum(nums []int) {}"); err != nil {
		t.Fatalf("UpdateMockInterviewWorkspace: %v", err)
	}
	subs := []models.PracticeSubscore{{Criterion: "System Design", Score: 30, Note: "Skipped trade-offs."}}
	if err := repo.UpdateMockInterviewFeedbackWithSubscores("iv-test-1", "ready", 25, subs, "Incomplete", "### Summary\nCandidate declined to answer."); err != nil {
		t.Fatalf("UpdateMockInterviewFeedbackWithSubscores: %v", err)
	}

	got, err := repo.GetMockInterview("iv-test-1")
	if err != nil {
		t.Fatalf("GetMockInterview: %v", err)
	}
	if got.EndReason != "agent_ended" || got.DurationSeconds != 95 || len(got.Transcript) != 2 || got.Mode != "voice" {
		t.Fatalf("unexpected interview record: %+v", got)
	}
	if got.FeedbackStatus != "ready" || got.OverallScore != 25 || got.Verdict != "Incomplete" || len(got.Subscores) != 1 {
		t.Fatalf("unexpected feedback fields: %+v", got)
	}
	if got.WorkspaceText != "func twoSum(nums []int) {}" {
		t.Fatalf("unexpected workspace_text: %q", got.WorkspaceText)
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

func TestPracticeSessionBriefConversationAndZeroScoreStats(t *testing.T) {
	dir := t.TempDir()
	database, err := Open(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer database.Close()

	repo := NewRepository(database, dir)
	brief := &models.PracticeBrief{
		Title:       "P0 Checkout Incident",
		Setting:     "Friday 5pm release freeze",
		PersonaName: "Ananya Rao",
		PersonaRole: "Staff Backend Engineer",
		Stakes:      "Weekend customer payments at risk",
		Constraints: []string{"No rollback script exists"},
		OpeningLine: "Hey, checkout errors just spiked to 12%. What is your call?",
	}
	if err := repo.CreatePracticeSession(&models.PracticeSession{
		ID:           "pr-zero",
		ModuleID:     models.ModuleLeadership,
		ActivityType: "ownership_under_risk",
		Mode:         "text",
		Topic:        brief.Title,
		Brief:        brief,
	}); err != nil {
		t.Fatalf("CreatePracticeSession: %v", err)
	}
	if err := repo.UpdatePracticeConversationID("pr-zero", "conv-warm-1"); err != nil {
		t.Fatalf("UpdatePracticeConversationID: %v", err)
	}
	if err := repo.UpdatePracticeEvaluation("pr-zero", "completed", "ready", 0, nil, "Weak", "Minimal engagement.", ""); err != nil {
		t.Fatalf("UpdatePracticeEvaluation zero score: %v", err)
	}

	if err := repo.CreatePracticeSession(&models.PracticeSession{
		ID:           "pr-inc",
		ModuleID:     models.ModuleLeadership,
		ActivityType: "ownership_under_risk",
		Mode:         "text",
		Topic:        "Incomplete run",
	}); err != nil {
		t.Fatalf("CreatePracticeSession incomplete: %v", err)
	}
	if err := repo.UpdatePracticeEvaluation("pr-inc", "completed", "ready", 0, nil, "Incomplete", "No turns.", ""); err != nil {
		t.Fatalf("UpdatePracticeEvaluation incomplete: %v", err)
	}

	got, err := repo.GetPracticeSession("pr-zero")
	if err != nil {
		t.Fatalf("GetPracticeSession: %v", err)
	}
	if got.ConversationID != "conv-warm-1" || got.Brief == nil || got.Brief.PersonaName != "Ananya Rao" {
		t.Fatalf("unexpected practice session brief/conv: %+v", got)
	}

	stats, err := repo.GetPracticeModuleStats()
	if err != nil {
		t.Fatalf("GetPracticeModuleStats: %v", err)
	}
	st := stats[models.ModuleLeadership]
	if st.TotalSessions != 2 || st.Evaluated != 1 || st.AvgScore != 0 {
		t.Fatalf("expected 1 evaluated 0-score session (excluding Incomplete), got %+v", st)
	}
}
