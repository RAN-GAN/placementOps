package db_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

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

	// Verify report file was generated with a portable relative path
	if !strings.HasPrefix(saved.ReportPath, "reports/") {
		t.Errorf("expected relative report_path starting with reports/, got %q", saved.ReportPath)
	}
	fullReportPath := filepath.Join(tempDir, filepath.FromSlash(saved.ReportPath))
	if _, err := os.Stat(fullReportPath); os.IsNotExist(err) {
		t.Errorf("report file was not created: %s", fullReportPath)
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

func TestRepository_UpsertAndUpdatePlacement(t *testing.T) {
	tempDir := t.TempDir()
	database, err := db.Open(filepath.Join(tempDir, "test.db"))
	if err != nil {
		t.Fatalf("failed to open database: %v", err)
	}
	defer database.Close()

	repo := db.NewRepository(database, tempDir)

	initial := &models.Placement{
		CompanyName:        "Trainery One India",
		Role:               "Software Engineering Intern",
		JobType:            "6-Month Internship",
		Tier:               "Dream",
		Stipend:            "25000/month",
		EligibilityVerdict: models.VerdictEligible,
		MatchScore:         80,
		Deadline:           "2026-12-10 18:00",
		ApplyURL:           "https://trainery.example/apply",
		Status:             models.StatusApplied,
		Notes:              "Applied on portal",
		PrepInsights:       []string{"Revise SQL joins"},
	}

	created, updated, err := repo.UpsertPlacement(initial, "agent")
	if err != nil {
		t.Fatalf("initial UpsertPlacement failed: %v", err)
	}
	if updated {
		t.Fatalf("expected created=false for initial insert")
	}

	// Re-recording / updating the same company + role (even with updated deadline/OA date
	// and defaulted StatusDiscovered) must update the existing drive without duplicate errors.
	incoming := &models.Placement{
		CompanyName:  "trainery one india",
		Role:         "software engineering intern",
		Deadline:     "2026-12-12 23:59",
		OADate:       "2026-12-15",
		MatchScore:   85,
		Status:       models.StatusDiscovered,
		RoundNotes:   "OA link received",
		ApplyURL:     "https://trainery.example/apply",
		PrepInsights: []string{"Practice arrays and REST APIs"},
	}

	saved, wasUpdated, err := repo.UpsertPlacement(incoming, "agent")
	if err != nil {
		t.Fatalf("update UpsertPlacement failed: %v", err)
	}
	if !wasUpdated {
		t.Fatalf("expected wasUpdated=true when updating existing placement")
	}
	if saved.ID != created.ID {
		t.Fatalf("expected same ID %d, got %d", created.ID, saved.ID)
	}
	if saved.Deadline != "2026-12-12 23:59" || saved.OADate != "2026-12-15" {
		t.Fatalf("expected updated dates, got deadline=%q oa_date=%q", saved.Deadline, saved.OADate)
	}
	if saved.Status != models.StatusApplied {
		t.Fatalf("expected progressed status %q to be preserved when incoming defaulted to Discovered, got %q", models.StatusApplied, saved.Status)
	}
	if saved.Notes != "Applied on portal" || saved.Stipend != "25000/month" {
		t.Fatalf("expected omitted fields to be preserved, got notes=%q stipend=%q", saved.Notes, saved.Stipend)
	}

	list, err := repo.ListPlacements("All", "")
	if err != nil {
		t.Fatalf("list failed: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("expected 1 placement after upsert, got %d", len(list))
	}

	// Explicit status progression via MergeUpdatePlacement logs history.
	progressed, err := repo.MergeUpdatePlacement(created.ID, &models.Placement{
		Status: models.StatusOA,
	}, "agent")
	if err != nil {
		t.Fatalf("MergeUpdatePlacement status update failed: %v", err)
	}
	if progressed.Status != models.StatusOA {
		t.Fatalf("expected status OA Scheduled, got %q", progressed.Status)
	}
	history, err := repo.GetStatusHistory(created.ID)
	if err != nil || len(history) < 2 {
		t.Fatalf("expected status history entry for update, got len=%d err=%v", len(history), err)
	}
}

func TestRepository_MetricsFunnelVelocityAndSkillSplit(t *testing.T) {
	tempDir := t.TempDir()
	database, err := db.Open(filepath.Join(tempDir, "test.db"))
	if err != nil {
		t.Fatalf("failed to open database: %v", err)
	}
	defer database.Close()

	repo := db.NewRepository(database, tempDir)
	maxB := 0
	p1, err := repo.AddPlacement(&models.Placement{
		CompanyName:          "Acme",
		Role:                 "SDE",
		MinCGPA:              7.5,
		MinTenthPercentage:   60,
		MinTwelfthPercentage: 65,
		MaxActiveBacklogs:    &maxB,
		AllowedDegrees:       []string{"B.Tech", "B.E"},
		MatchingSkills:       []string{"Python", "Go"},
		MissingSkills:        []string{"Docker", "docker"},
		Status:               models.StatusDiscovered,
	}, "test")
	if err != nil {
		t.Fatalf("add p1: %v", err)
	}
	if p1.MaxActiveBacklogs == nil || *p1.MaxActiveBacklogs != 0 || p1.MinTenthPercentage != 60 || len(p1.AllowedDegrees) != 2 {
		t.Fatalf("cutoff fields not persisted: %+v", p1)
	}

	// Move p1: Discovered -> Applied -> OA Scheduled -> Rejected
	if err := repo.UpdateStatus(p1.ID, models.StatusApplied, "applied", "user"); err != nil {
		t.Fatal(err)
	}
	if err := repo.UpdateStatus(p1.ID, models.StatusOA, "oa", "user"); err != nil {
		t.Fatal(err)
	}
	if err := repo.UpdateStatus(p1.ID, models.StatusRejected, "rejected after OA", "user"); err != nil {
		t.Fatal(err)
	}

	// Add second drive with overlapping case-different skill
	_, err = repo.AddPlacement(&models.Placement{
		CompanyName:    "Beta",
		Role:           "Backend",
		MatchingSkills: []string{"python"},
		MissingSkills:  []string{"Kubernetes"},
		Status:         models.StatusDiscovered,
	}, "test")
	if err != nil {
		t.Fatal(err)
	}

	metrics, err := repo.GetMetrics()
	if err != nil {
		t.Fatalf("GetMetrics: %v", err)
	}

	// Stage-reached funnel should count p1 as having reached Applied and OA Scheduled despite later rejection.
	stageCounts := map[string]int{}
	for _, st := range metrics.FunnelStages {
		stageCounts[st.Stage] = st.ReachedCount
	}
	if stageCounts["Discovered"] != 2 || stageCounts["Applied"] != 1 || stageCounts["OA Scheduled"] != 1 || stageCounts["Interview"] != 0 {
		t.Fatalf("unexpected funnel stage counts: %+v", stageCounts)
	}

	// Matched vs Missing skills should be split and case-normalized (Python + python -> 2, Docker + docker -> 1).
	if len(metrics.MatchedSkills) != 2 || metrics.MatchedSkills[0].Count != 2 {
		t.Fatalf("expected case-normalized matched skills with count 2, got %+v", metrics.MatchedSkills)
	}
	if len(metrics.MissingSkills) != 2 || metrics.MissingSkills[0].Count != 1 {
		t.Fatalf("expected deduplicated missing skills, got %+v", metrics.MissingSkills)
	}
}

func TestRenderApplicationsMarkdown_NormalizesPaths(t *testing.T) {
	tablePath := filepath.Join("/data", "data", "applications.md")
	placements := []models.Placement{
		{ReportNumber: 1, CompanyName: "A", Role: "SDE", ReportPath: "reports/001-a.md"},
		{ReportNumber: 2, CompanyName: "B", Role: "SDE", ReportPath: "/Users/alice/placement-tracker/reports/002-b.md"},
		{ReportNumber: 3, CompanyName: "C", Role: "SDE", ReportPath: `C:\Users\alice\placement-tracker\reports\003-c.md`},
	}

	rendered := db.RenderApplicationsMarkdown(tablePath, placements, time.Unix(0, 0))
	for _, want := range []string{
		"[Report](../reports/001-a.md)",
		"[Report](../reports/002-b.md)",
		"[Report](../reports/003-c.md)",
	} {
		if !strings.Contains(rendered, want) {
			t.Fatalf("expected %q in rendered markdown:\n%s", want, rendered)
		}
	}
}

func TestRepository_SetArchivedAndMetrics(t *testing.T) {
	tempDir := t.TempDir()
	database, err := db.Open(filepath.Join(tempDir, "test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer database.Close()

	repo := db.NewRepository(database, tempDir)
	saved, err := repo.AddPlacement(&models.Placement{
		CompanyName: "ClosedCorp",
		Role:        "SWE",
		Status:      models.StatusRejected,
	}, "test")
	if err != nil {
		t.Fatalf("AddPlacement: %v", err)
	}
	if saved.Archived {
		t.Fatal("expected new placement to default to Archived=false")
	}

	archived, err := repo.SetArchived(saved.ID, true)
	if err != nil {
		t.Fatalf("SetArchived(true): %v", err)
	}
	if !archived.Archived {
		t.Fatal("expected Archived=true after SetArchived(true)")
	}

	metrics, err := repo.GetMetrics()
	if err != nil {
		t.Fatalf("GetMetrics: %v", err)
	}
	if metrics.TotalDrives != 1 || metrics.RejectedCount != 1 {
		t.Fatalf("expected archived closed drive to remain in metrics, got %+v", metrics)
	}

	// Reopening an archived drive clears Archived.
	if err := repo.UpdateStatus(saved.ID, models.StatusInterview, "reopened", "user"); err != nil {
		t.Fatalf("UpdateStatus: %v", err)
	}
	reopened, err := repo.GetPlacement(saved.ID)
	if err != nil {
		t.Fatalf("GetPlacement: %v", err)
	}
	if reopened.Archived || reopened.Status != models.StatusInterview {
		t.Fatalf("expected reopened drive to unarchive, got %+v", reopened)
	}
}
