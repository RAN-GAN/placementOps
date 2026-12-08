package db_test

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
	"time"

	"placement-tracker/internal/db"
	"placement-tracker/internal/models"
)

func openTestRepo(t *testing.T) (*db.Repository, func()) {
	t.Helper()
	tempDir, err := os.MkdirTemp("", "resume-db-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	database, err := db.Open(filepath.Join(tempDir, "test.db"))
	if err != nil {
		os.RemoveAll(tempDir)
		t.Fatalf("failed to open db: %v", err)
	}
	repo := db.NewRepository(database, tempDir)
	return repo, func() {
		_ = database.Close()
		_ = os.RemoveAll(tempDir)
	}
}

func TestResumeCRUDAndLatestAndPlacementSetNull(t *testing.T) {
	repo, cleanup := openTestRepo(t)
	defer cleanup()

	// Create a placement first
	p, err := repo.AddPlacement(&models.Placement{
		CompanyName:        "Stripe",
		Role:               "Backend Intern",
		EligibilityVerdict: models.VerdictEligible,
		MatchScore:         90,
		Status:             models.StatusDiscovered,
	}, "test")
	if err != nil {
		t.Fatalf("AddPlacement failed: %v", err)
	}

	// Create master resume
	master, err := repo.CreateResume(&models.Resume{
		Name:       "Master Resume",
		IsMaster:   true,
		TemplateID: "ats-classic",
	})
	if err != nil {
		t.Fatalf("CreateResume master failed: %v", err)
	}
	if master.Slug != "master-resume" {
		t.Fatalf("expected slug master-resume, got %q", master.Slug)
	}
	if !master.IsMaster {
		t.Fatalf("expected IsMaster=true")
	}

	// Sleep briefly so timestamps differ and create tailored resume
	time.Sleep(15 * time.Millisecond)
	pid := p.ID
	tailored, err := repo.CreateResume(&models.Resume{
		PlacementID: &pid,
		Name:        "Stripe — Backend Intern",
		IsMaster:    false,
		TailorNotes: "Focused on distributed systems",
	})
	if err != nil {
		t.Fatalf("CreateResume tailored failed: %v", err)
	}
	if tailored.CompanyName != "Stripe" || tailored.Role != "Backend Intern" {
		t.Fatalf("expected joined company/role, got %q / %q", tailored.CompanyName, tailored.Role)
	}

	// Latest resume should be tailored
	latest, err := repo.GetLatestResume()
	if err != nil {
		t.Fatalf("GetLatestResume failed: %v", err)
	}
	if latest.ID != tailored.ID {
		t.Fatalf("expected latest ID %d, got %d", tailored.ID, latest.ID)
	}

	// Master resume should still be master
	gotMaster, err := repo.GetMasterResume()
	if err != nil {
		t.Fatalf("GetMasterResume failed: %v", err)
	}
	if gotMaster.ID != master.ID {
		t.Fatalf("expected master ID %d, got %d", master.ID, gotMaster.ID)
	}

	// Update PDF meta
	updated, err := repo.UpdateResumePDFMeta(tailored.ID, "resumes/stripe-backend-intern/main.pdf", 1, "success", "")
	if err != nil {
		t.Fatalf("UpdateResumePDFMeta failed: %v", err)
	}
	if updated.PageCount != 1 || updated.PDFPath == "" || updated.LastCompiledAt == nil {
		t.Fatalf("expected PDF meta updated, got %+v", updated)
	}

	// List filtered by placement
	byPlacement, err := repo.ListResumes(&pid)
	if err != nil {
		t.Fatalf("ListResumes by placement failed: %v", err)
	}
	if len(byPlacement) != 1 || byPlacement[0].ID != tailored.ID {
		t.Fatalf("expected 1 resume for placement, got %+v", byPlacement)
	}

	// SetMasterResume switches master atomically
	if err := repo.SetMasterResume(tailored.ID); err != nil {
		t.Fatalf("SetMasterResume failed: %v", err)
	}
	newMaster, err := repo.GetMasterResume()
	if err != nil {
		t.Fatalf("GetMasterResume after switch failed: %v", err)
	}
	if newMaster.ID != tailored.ID {
		t.Fatalf("expected new master ID %d, got %d", tailored.ID, newMaster.ID)
	}

	// Assistant messages
	userMsg, err := repo.AddResumeAssistantMessage(&models.ResumeAssistantMessage{
		ResumeID: tailored.ID,
		Role:     "user",
		Content:  "Trim to 1 page",
	})
	if err != nil || userMsg.ID == 0 {
		t.Fatalf("AddResumeAssistantMessage user failed: %v", err)
	}
	aiMsg, err := repo.AddResumeAssistantMessage(&models.ResumeAssistantMessage{
		ResumeID:       tailored.ID,
		Role:           "assistant",
		Content:        "Tightened bullets.",
		ProposedSource: "= Pradeep",
	})
	if err != nil {
		t.Fatalf("AddResumeAssistantMessage assistant failed: %v", err)
	}
	if err := repo.MarkResumeAssistantApplied(aiMsg.ID); err != nil {
		t.Fatalf("MarkResumeAssistantApplied failed: %v", err)
	}
	msgs, err := repo.ListResumeAssistantMessages(tailored.ID)
	if err != nil || len(msgs) != 2 || !msgs[1].Applied {
		t.Fatalf("unexpected assistant messages: %+v, err=%v", msgs, err)
	}

	// Deleting placement sets placement_id to NULL rather than deleting resume
	if err := repo.DeletePlacement(p.ID); err != nil {
		t.Fatalf("DeletePlacement failed: %v", err)
	}
	afterDelete, err := repo.GetResume(tailored.ID)
	if err != nil {
		t.Fatalf("GetResume after placement delete failed: %v", err)
	}
	if afterDelete.PlacementID != nil {
		t.Fatalf("expected PlacementID nil after placement delete, got %v", *afterDelete.PlacementID)
	}

	// DeleteResume cascades assistant messages
	if err := repo.DeleteResume(tailored.ID); err != nil {
		t.Fatalf("DeleteResume failed: %v", err)
	}
	if _, err := repo.GetResume(tailored.ID); err != sql.ErrNoRows {
		t.Fatalf("expected sql.ErrNoRows after delete, got %v", err)
	}
}
