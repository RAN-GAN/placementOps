package db_test

import (
	"os"
	"path/filepath"
	"testing"

	"placement-tracker/internal/db"
	"placement-tracker/internal/models"
)

func TestRepository_AddAndListPlacement(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "placement-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "test.db")
	database, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("failed to open database: %v", err)
	}
	defer database.Close()

	repo := db.NewRepository(database, tempDir)

	p := &models.Placement{
		CompanyName:        "Google",
		Role:               "Software Engineer",
		JobType:            "Full-time",
		Tier:               "Super Dream",
		Location:           "Bangalore",
		CTC:                "32 LPA",
		CTCNumeric:         32.0,
		EligibilityVerdict: models.VerdictEligible,
		EligibilityReasons: []string{"CGPA 8.5 >= 7.5 minimum", "CSE branch allowed", "0 backlogs"},
		MinCGPA:            7.5,
		AllowedBranches:    []string{"CSE", "IT", "ECE"},
		GraduationYear:     2026,
		MatchScore:         88,
		MatchingSkills:     []string{"C++", "Go", "Data Structures", "System Design"},
		MissingSkills:      []string{"Large Scale Distributed Systems"},
		PrepInsights:       []string{"Focus on LeetCode Medium/Hard Graphs and DP", "Practice ACID transactions in DBMS"},
		Deadline:           "2026-11-10 18:00",
		OADate:             "2026-11-12",
		ApplyURL:           "https://careers.google.com/jobs/123",
		Status:             models.StatusDiscovered,
		Notes:              "Need to review Graph Algorithms",
	}

	saved, err := repo.AddPlacement(p, "test")
	if err != nil {
		t.Fatalf("failed to add placement: %v", err)
	}

	if saved.ID == 0 {
		t.Errorf("expected non-zero ID, got %d", saved.ID)
	}
	if saved.ReportNumber != 1 {
		t.Errorf("expected ReportNumber 1, got %d", saved.ReportNumber)
	}

	// Verify report file was generated
	if _, err := os.Stat(saved.ReportPath); os.IsNotExist(err) {
		t.Errorf("report file was not created: %s", saved.ReportPath)
	}

	// Verify applications.md was generated
	tablePath := filepath.Join(tempDir, "data", "applications.md")
	if _, err := os.Stat(tablePath); os.IsNotExist(err) {
		t.Errorf("applications.md was not created: %s", tablePath)
	}

	// List placements
	list, err := repo.ListPlacements("All", "")
	if err != nil {
		t.Fatalf("failed to list placements: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("expected 1 placement, got %d", len(list))
	}
	if list[0].CompanyName != "Google" {
		t.Errorf("expected Google, got %s", list[0].CompanyName)
	}

	// Test status update
	err = repo.UpdateStatus(saved.ID, models.StatusApplied, "Submitted resume via portal", "user")
	if err != nil {
		t.Fatalf("failed to update status: %v", err)
	}

	updated, err := repo.GetPlacement(saved.ID)
	if err != nil {
		t.Fatalf("failed to get updated placement: %v", err)
	}
	if updated.Status != models.StatusApplied {
		t.Errorf("expected status Applied, got %s", updated.Status)
	}

	// Test metrics
	metrics, err := repo.GetMetrics()
	if err != nil {
		t.Fatalf("failed to get metrics: %v", err)
	}
	if metrics.TotalDrives != 1 {
		t.Errorf("expected 1 total drive, got %d", metrics.TotalDrives)
	}
	if metrics.AppliedCount != 1 {
		t.Errorf("expected 1 applied, got %d", metrics.AppliedCount)
	}
	if metrics.AvgCTC != 32.0 {
		t.Errorf("expected AvgCTC 32.0, got %f", metrics.AvgCTC)
	}
}
