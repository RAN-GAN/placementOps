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
	script := "#!/bin/sh\n" +
		`echo '{"event":"init","conversation_id":"conv-auto-1"}'` + "\n" +
		`echo '{"event":"result","result":{"conversation_id":"conv-auto-1","status":"SUCCESS","response":"Updated drive:\n` + "```" + `json\n{\"company_name\":\"Trainery One India\",\"role\":\"Software Engineering Intern\",\"oa_date\":\"2026-12-14\",\"match_score\":88,\"eligibility_verdict\":\"ELIGIBLE\",\"status\":\"OA Scheduled\"}\n` + "```" + `"}}'` + "\n"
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
