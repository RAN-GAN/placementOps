package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"

	"placement-tracker/internal/db"
	"placement-tracker/internal/models"
)

func TestAgentStreamAutoAppliesDecisionAndUpdatesExistingDrive(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake agy script is POSIX-only")
	}

	srv, dir := newTestServer(t)

	// Seed an existing drive to verify updates do not trigger duplicate errors.
	existing, err := srv.repo.AddPlacement(&models.Placement{
		CompanyName:        "Trainery One India",
		Role:               "Software Engineering Intern",
		Stipend:            "20000/month",
		EligibilityVerdict: models.VerdictEligible,
		MatchScore:         75,
		Deadline:           "2026-12-10",
		Status:             models.StatusApplied,
	}, "test")
	if err != nil {
		t.Fatalf("seed placement: %v", err)
	}

	// Fake cold agy binary that returns an evaluation JSON block in its final response
	// without executing the CLI directly.
	fakeAgy := filepath.Join(dir, "fake-agy")
	script := "#!/bin/sh\ncat <<'EOF'\n" +
		`{"event":"init","conversation_id":"conv-auto-1"}` + "\n" +
		`{"event":"result","result":{"conversation_id":"conv-auto-1","status":"SUCCESS","response":"Updated drive:\n` + "```" + `json\n{\"company_name\":\"Trainery One India\",\"role\":\"Software Engineering Intern\",\"oa_date\":\"2026-12-14\",\"match_score\":88,\"eligibility_verdict\":\"ELIGIBLE\",\"status\":\"OA Scheduled\"}\n` + "```" + `"}}` + "\n" +
		"EOF\n"
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}
	t.Setenv("AGY_BIN", fakeAgy)
	t.Setenv("PLACEMENT_AGENT_MODE", "cold")

	reqBody := bytes.NewBufferString(`{"prompt":"Update Trainery One India drive with OA on Dec 14"}`)
	req := httptest.NewRequest(http.MethodPost, "/api/agent/stream", reqBody)
	rec := httptest.NewRecorder()

	srv.handleAgentStream(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	sseBody := rec.Body.String()
	if strings.Contains(sseBody, "event: record_draft") {
		t.Fatalf("record_draft event should not be emitted: %s", sseBody)
	}
	if !strings.Contains(sseBody, "event: pipeline_updated") {
		t.Fatalf("expected pipeline_updated SSE event, got: %s", sseBody)
	}

	updated, err := srv.repo.GetPlacement(existing.ID)
	if err != nil {
		t.Fatalf("get updated placement: %v", err)
	}
	if updated.OADate != "2026-12-14" || updated.MatchScore != 88 || updated.Status != models.StatusOA {
		t.Fatalf("expected AI decision to update placement, got oa_date=%q match=%d status=%q", updated.OADate, updated.MatchScore, updated.Status)
	}
	if updated.Stipend != "20000/month" {
		t.Fatalf("expected existing stipend to be preserved, got %q", updated.Stipend)
	}

	list, err := srv.repo.ListPlacements("All", "")
	if err != nil {
		t.Fatalf("list placements: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("expected 1 placement (updated in place), got %d", len(list))
	}
}

func TestPlacementsPostAndPatchUpdateWithoutDuplicateError(t *testing.T) {
	srv, _ := newTestServer(t)

	saved, err := srv.repo.AddPlacement(&models.Placement{
		CompanyName: "Trainery One India",
		Role:        "Software Engineering Intern",
		Status:      models.StatusDiscovered,
	}, "web_manual")
	if err != nil {
		t.Fatalf("seed placement: %v", err)
	}

	// POST with id updates existing placement cleanly.
	payload, _ := json.Marshal(map[string]any{
		"id":           saved.ID,
		"company_name": "Trainery One India",
		"role":         "Software Engineering Intern",
		"deadline":     "2026-12-20",
		"status":       "Applied",
	})
	postReq := httptest.NewRequest(http.MethodPost, "/api/placements", bytes.NewReader(payload))
	postRec := httptest.NewRecorder()
	srv.handlePlacements(postRec, postReq)
	if postRec.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", postRec.Code, postRec.Body.String())
	}

	// PATCH /api/placements/{id} updates cleanly.
	patchBody, _ := json.Marshal(map[string]any{
		"company_name": "Trainery One India",
		"role":         "Software Engineering Intern",
		"oa_date":      "2026-12-22",
	})
	patchReq := httptest.NewRequest(http.MethodPatch, "/api/placements/"+strconv.FormatInt(saved.ID, 10), bytes.NewReader(patchBody))
	patchRec := httptest.NewRecorder()
	srv.handlePlacementByID(patchRec, patchReq)
	if patchRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on PATCH, got %d: %s", patchRec.Code, patchRec.Body.String())
	}

	got, err := srv.repo.GetPlacement(saved.ID)
	if err != nil {
		t.Fatalf("get placement: %v", err)
	}
	if got.Deadline != "2026-12-20" || got.OADate != "2026-12-22" || got.Status != models.StatusApplied {
		t.Fatalf("unexpected updated fields: deadline=%q oa=%q status=%q", got.Deadline, got.OADate, got.Status)
	}
}

func TestHandleReportContentResolvesIDReportNumberAndDownload(t *testing.T) {
	srv, _ := newTestServer(t)

	first, err := srv.repo.AddPlacement(&models.Placement{
		CompanyName: "Alpha Corp",
		Role:        "SWE",
	}, "test")
	if err != nil {
		t.Fatalf("add first: %v", err)
	}
	second, err := srv.repo.AddPlacement(&models.Placement{
		CompanyName:  "Beta Corp",
		Role:         "Backend Intern",
		ReportNumber: 5,
	}, "test")
	if err != nil {
		t.Fatalf("add second: %v", err)
	}
	// Delete first so id=1 no longer exists, and second has id=2, report_number=5.
	if err := srv.repo.DeletePlacement(first.ID); err != nil {
		t.Fatalf("delete first: %v", err)
	}

	// 1. Lookup by placement.id
	recByID := httptest.NewRecorder()
	srv.handleReportContent(recByID, httptest.NewRequest(http.MethodGet, "/api/reports/"+strconv.FormatInt(second.ID, 10), nil))
	if recByID.Code != http.StatusOK || !strings.Contains(recByID.Body.String(), "Beta Corp") {
		t.Fatalf("expected Beta Corp report by id=%d, got %d: %s", second.ID, recByID.Code, recByID.Body.String())
	}

	// 2. Lookup by report_number fallback & ?by=report_number
	recByRep := httptest.NewRecorder()
	srv.handleReportContent(recByRep, httptest.NewRequest(http.MethodGet, "/api/reports/5", nil))
	if recByRep.Code != http.StatusOK || !strings.Contains(recByRep.Body.String(), "Beta Corp") {
		t.Fatalf("expected Beta Corp report by report_number=5 fallback, got %d: %s", recByRep.Code, recByRep.Body.String())
	}

	// 3. Download flag sets attachment header
	recDL := httptest.NewRecorder()
	srv.handleReportContent(recDL, httptest.NewRequest(http.MethodGet, "/api/reports/"+strconv.FormatInt(second.ID, 10)+"?download=1", nil))
	if recDL.Code != http.StatusOK || !strings.Contains(recDL.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("expected attachment Content-Disposition, got %d headers=%v", recDL.Code, recDL.Header())
	}
}

func TestProfileChangeFlagsNeedsReverifyAndPatchClearsFields(t *testing.T) {
	srv, dir := newTestServer(t)

	initialProfile := `{"name":"Asha","education":{"college":"NIT","degree":"B.Tech","branch":"CSE","branch_code":"CSE","graduation_year":2027,"cgpa":8.5,"active_backlogs":0},"skills":{"languages":["Go"]}}`
	if err := os.WriteFile(filepath.Join(dir, "profile.json"), []byte(initialProfile), 0644); err != nil {
		t.Fatal(err)
	}

	saved, err := srv.repo.AddPlacement(&models.Placement{
		CompanyName:     "Acme",
		Role:            "SDE",
		RejectionReason: "Pending",
		Status:          models.StatusDiscovered,
	}, "test")
	if err != nil {
		t.Fatal(err)
	}

	// Update CGPA and active_backlogs via PUT /api/profile -> should set needs_reverify on existing placements.
	updatedProfile := `{"name":"Asha","education":{"college":"NIT","degree":"B.Tech","branch":"CSE","branch_code":"CSE","graduation_year":2027,"cgpa":7.2,"active_backlogs":1},"skills":{"languages":["Go"]}}`
	profReq := httptest.NewRequest(http.MethodPut, "/api/profile", strings.NewReader(updatedProfile))
	profRec := httptest.NewRecorder()
	srv.handleProfile(profRec, profReq)
	if profRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on PUT /api/profile, got %d: %s", profRec.Code, profRec.Body.String())
	}

	flagged, err := srv.repo.GetPlacement(saved.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !flagged.NeedsReverify {
		t.Fatalf("expected placement needs_reverify=true after CGPA/backlog update")
	}

	// PATCH /api/placements/{id} can clear rejection_reason and clear needs_reverify.
	patchPayload := `{"company_name":"Acme","role":"SDE","rejection_reason":"","allowed_degrees":["B.Tech"],"min_tenth_percentage":60,"max_active_backlogs":0}`
	patchReq := httptest.NewRequest(http.MethodPatch, "/api/placements/"+strconv.FormatInt(saved.ID, 10), strings.NewReader(patchPayload))
	patchRec := httptest.NewRecorder()
	srv.handlePlacementByID(patchRec, patchReq)
	if patchRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on PATCH, got %d: %s", patchRec.Code, patchRec.Body.String())
	}

	cleared, err := srv.repo.GetPlacement(saved.ID)
	if err != nil {
		t.Fatal(err)
	}
	if cleared.NeedsReverify || cleared.RejectionReason != "" || cleared.MinTenthPercentage != 60 || cleared.MaxActiveBacklogs == nil || *cleared.MaxActiveBacklogs != 0 {
		t.Fatalf("unexpected cleared placement state: %+v", cleared)
	}
}

func TestPlacementRecordAndSyncEndpoints(t *testing.T) {
	dir := t.TempDir()
	database, err := db.Open(filepath.Join(dir, "placements.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	repo := db.NewRepository(database, dir)
	srv := NewServer(repo, filepath.Join(dir, "profile.json"), "127.0.0.1", 0)
	t.Cleanup(func() { srv.Close() })

	// 1. POST /api/placements/record creates a new placement
	createBody := `{"company_name":"Stripe","role":"Backend Intern","ctc":"20 LPA","eligibility_verdict":"ELIGIBLE","match_score":90}`
	req := httptest.NewRequest(http.MethodPost, "/api/placements/record?source=cli", strings.NewReader(createBody))
	rec := httptest.NewRecorder()
	srv.handlePlacementRecord(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 on /api/placements/record, got %d: %s", rec.Code, rec.Body.String())
	}
	var createdResp struct {
		Placement models.Placement `json:"placement"`
		Updated   bool             `json:"updated"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &createdResp); err != nil {
		t.Fatalf("decode record response: %v", err)
	}
	if createdResp.Updated || createdResp.Placement.ID == 0 {
		t.Fatalf("expected new placement created, got %+v", createdResp)
	}

	// 2. POST /api/placements/record with same company+role updates existing placement
	updateBody := `{"company_name":"Stripe","role":"Backend Intern","oa_date":"2026-12-20","status":"OA Scheduled"}`
	req2 := httptest.NewRequest(http.MethodPost, "/api/placements/record", strings.NewReader(updateBody))
	rec2 := httptest.NewRecorder()
	srv.handlePlacementRecord(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 on upsert update, got %d: %s", rec2.Code, rec2.Body.String())
	}
	var updatedResp struct {
		Placement models.Placement `json:"placement"`
		Updated   bool             `json:"updated"`
	}
	_ = json.Unmarshal(rec2.Body.Bytes(), &updatedResp)
	if !updatedResp.Updated || updatedResp.Placement.ID != createdResp.Placement.ID || updatedResp.Placement.OADate != "2026-12-20" {
		t.Fatalf("expected existing placement updated, got %+v", updatedResp)
	}

	// 3. POST /api/sync and POST /api/sync?check=1
	syncRec := httptest.NewRecorder()
	srv.handleSync(syncRec, httptest.NewRequest(http.MethodPost, "/api/sync", nil))
	if syncRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/sync, got %d: %s", syncRec.Code, syncRec.Body.String())
	}
	checkRec := httptest.NewRecorder()
	srv.handleSync(checkRec, httptest.NewRequest(http.MethodPost, "/api/sync?check=1", nil))
	if checkRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/sync?check=1, got %d: %s", checkRec.Code, checkRec.Body.String())
	}

	// 4. Report fallback for migrated host Windows/Unix path when file exists in rootDir/reports
	if err := os.WriteFile(filepath.Join(dir, "reports", "migrated-report.md"), []byte("# Migrated Report Content\n"), 0644); err != nil {
		t.Fatal(err)
	}
	_, err = database.Exec(`UPDATE placements SET report_path = ? WHERE id = ?`, `C:\Users\dev\placement-tracker\reports\migrated-report.md`, createdResp.Placement.ID)
	if err != nil {
		t.Fatal(err)
	}
	repRec := httptest.NewRecorder()
	srv.handleReportContent(repRec, httptest.NewRequest(http.MethodGet, "/api/reports/"+strconv.FormatInt(createdResp.Placement.ID, 10), nil))
	if repRec.Code != http.StatusOK || !strings.Contains(repRec.Body.String(), "Migrated Report Content") {
		t.Fatalf("expected migrated report file fallback, got %d: %s", repRec.Code, repRec.Body.String())
	}
}
