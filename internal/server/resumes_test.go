package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"placement-tracker/internal/models"
)

func TestResumesCRUDLatestPDFAndGuards(t *testing.T) {
	srv, dir := newTestServer(t)

	// 1. /api/resumes/latest returns 404 when empty
	rec := httptest.NewRecorder()
	srv.handleResumeRoutes(rec, httptest.NewRequest(http.MethodGet, "/api/resumes/latest", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when no resumes exist, got %d", rec.Code)
	}

	// 2. Seed profile.json and create resume in "profile" mode
	profileJSON := `{"name":"Ada Lovelace","email":"ada@example.com","education":{"college":"Analytical Institute","degree":"B.Tech","branch":"CSE","graduation_year":2027,"cgpa":9.1},"skills":{"languages":["Go","Python"],"frontend":[],"backend":["REST APIs"],"databases":["PostgreSQL"],"tools_and_devops":["Docker"],"core_cs":["OS"]},"projects":[{"title":"Engine","tech_stack":["Go"],"description":"Fast engine"}]}`
	if err := os.WriteFile(filepath.Join(dir, "profile.json"), []byte(profileJSON), 0644); err != nil {
		t.Fatal(err)
	}

	createBody := bytes.NewBufferString(`{"mode":"profile"}`)
	createRec := httptest.NewRecorder()
	srv.handleResumes(createRec, httptest.NewRequest(http.MethodPost, "/api/resumes", createBody))
	if createRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 creating profile resume, got %d: %s", createRec.Code, createRec.Body.String())
	}

	var createdBundle struct {
		Resume        models.Resume `json:"resume"`
		SourceContent string        `json:"source_content"`
	}
	if err := json.Unmarshal(createRec.Body.Bytes(), &createdBundle); err != nil {
		t.Fatalf("decode created bundle: %v", err)
	}
	if !createdBundle.Resume.IsMaster || !strings.Contains(createdBundle.SourceContent, "ADA LOVELACE") {
		t.Fatalf("unexpected profile resume bundle: %+v", createdBundle.Resume)
	}

	// 3. Create a second resume from template and verify /latest returns it
	time.Sleep(15 * time.Millisecond)
	create2Rec := httptest.NewRecorder()
	srv.handleResumes(create2Rec, httptest.NewRequest(http.MethodPost, "/api/resumes", bytes.NewBufferString(`{"mode":"template","name":"Second Resume"}`)))
	if create2Rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for template resume, got %d", create2Rec.Code)
	}
	var bundle2 struct {
		Resume models.Resume `json:"resume"`
	}
	_ = json.Unmarshal(create2Rec.Body.Bytes(), &bundle2)

	latestRec := httptest.NewRecorder()
	srv.handleResumeRoutes(latestRec, httptest.NewRequest(http.MethodGet, "/api/resumes/latest", nil))
	if latestRec.Code != http.StatusOK {
		t.Fatalf("expected 200 from /latest, got %d", latestRec.Code)
	}
	var latestBundle struct {
		Resume models.Resume `json:"resume"`
	}
	_ = json.Unmarshal(latestRec.Body.Bytes(), &latestBundle)
	if latestBundle.Resume.ID != bundle2.Resume.ID {
		t.Fatalf("expected /latest to return resume %d, got %d", bundle2.Resume.ID, latestBundle.Resume.ID)
	}

	// 4. PUT /api/resumes/{id} updates source_content atomically
	updateRec := httptest.NewRecorder()
	updateReq := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/resumes/%d", bundle2.Resume.ID), bytes.NewBufferString(`{"source_content":"= Updated Resume","page_count":1,"compile_status":"success"}`))
	srv.handleResumeRoutes(updateRec, updateReq)
	if updateRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on PUT resume, got %d: %s", updateRec.Code, updateRec.Body.String())
	}

	srcRec := httptest.NewRecorder()
	srv.handleResumeRoutes(srcRec, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/resumes/%d/source", bundle2.Resume.ID), nil))
	if srcRec.Code != http.StatusOK || strings.TrimSpace(srcRec.Body.String()) != "= Updated Resume" {
		t.Fatalf("expected updated source from /source, got %d: %q", srcRec.Code, srcRec.Body.String())
	}

	// 5. PUT /api/resumes/{id}/pdf rejects invalid bytes and accepts valid %PDF-
	badPDFRec := httptest.NewRecorder()
	srv.handleResumeRoutes(badPDFRec, httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/resumes/%d/pdf", bundle2.Resume.ID), bytes.NewBufferString("not-a-pdf")))
	if badPDFRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for non-PDF payload, got %d", badPDFRec.Code)
	}

	pdfBytes := []byte("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n")
	okPDFReq := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/resumes/%d/pdf?page_count=1", bundle2.Resume.ID), bytes.NewReader(pdfBytes))
	okPDFReq.Header.Set("Content-Type", "application/pdf")
	okPDFRec := httptest.NewRecorder()
	srv.handleResumeRoutes(okPDFRec, okPDFReq)
	if okPDFRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on valid PDF upload, got %d: %s", okPDFRec.Code, okPDFRec.Body.String())
	}

	getPDFRec := httptest.NewRecorder()
	srv.handleResumeRoutes(getPDFRec, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/resumes/%d/pdf?download=1", bundle2.Resume.ID), nil))
	if getPDFRec.Code != http.StatusOK || !bytes.Equal(getPDFRec.Body.Bytes(), pdfBytes) {
		t.Fatalf("expected stored PDF bytes, got %d", getPDFRec.Code)
	}
	if !strings.Contains(getPDFRec.Header().Get("Content-Disposition"), "attachment") {
		t.Fatalf("expected attachment Content-Disposition, got %q", getPDFRec.Header().Get("Content-Disposition"))
	}

	// 6. Path traversal guards
	for _, badPath := range []string{"../profile.json", "/etc/passwd", "data/uploads/x.pdf", "resumes/../../secret", "resumes/"} {
		if _, _, err := srv.resolveResumeWorkspacePath(badPath); err == nil {
			t.Fatalf("expected resolveResumeWorkspacePath(%q) to fail", badPath)
		}
	}

	// 7. DELETE removes DB row and directory
	delRec := httptest.NewRecorder()
	srv.handleResumeRoutes(delRec, httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/resumes/%d", bundle2.Resume.ID), nil))
	if delRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on DELETE, got %d", delRec.Code)
	}
	if _, err := os.Stat(filepath.Join(dir, "resumes", bundle2.Resume.Slug)); !os.IsNotExist(err) {
		t.Fatalf("expected resume directory to be removed")
	}
}

func TestResumeAssistantAndTailorPlacementSSE(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake agy script is POSIX-only")
	}

	srv, dir := newTestServer(t)

	// Seed profile, cv.md, placement, and master resume
	if err := os.WriteFile(filepath.Join(dir, "profile.json"), []byte(`{"name":"Pradeep","education":{"college":"SKCET","degree":"M.Tech","branch":"CSE","graduation_year":2028,"cgpa":8},"skills":{"languages":["Go"]}}`), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "cv.md"), []byte("# Pradeep\n## Projects\n### Rendis\nBuilt in Go."), 0644); err != nil {
		t.Fatal(err)
	}
	placement, err := srv.repo.AddPlacement(&models.Placement{
		CompanyName:        "Cloudflare",
		Role:               "Systems Engineer Intern",
		EligibilityVerdict: models.VerdictEligible,
		MatchScore:         92,
		MatchingSkills:     []string{"Go", "TCP"},
		Status:             models.StatusDiscovered,
	}, "test")
	if err != nil {
		t.Fatalf("seed placement: %v", err)
	}

	masterRec := httptest.NewRecorder()
	srv.handleResumes(masterRec, httptest.NewRequest(http.MethodPost, "/api/resumes", bytes.NewBufferString(`{"mode":"profile","name":"Master Resume","is_master":true}`)))
	if masterRec.Code != http.StatusCreated {
		t.Fatalf("create master resume: %d %s", masterRec.Code, masterRec.Body.String())
	}
	var masterBundle struct {
		Resume models.Resume `json:"resume"`
	}
	_ = json.Unmarshal(masterRec.Body.Bytes(), &masterBundle)

	// Validation: empty prompt on /assistant -> 400
	badAssistRec := httptest.NewRecorder()
	srv.handleResumeRoutes(badAssistRec, httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/resumes/%d/assistant", masterBundle.Resume.ID), bytes.NewBufferString(`{"prompt":"   "}`)))
	if badAssistRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty assistant prompt, got %d", badAssistRec.Code)
	}

	// Mock agy binary returning structured JSON for assistant & tailor
	fakeAgy := filepath.Join(dir, "fake-agy")
	script := `#!/bin/sh
cat <<'EOF'
{"event":"init","conversation_id":"conv-resume-1"}
{"event":"result","result":{"conversation_id":"conv-resume-1","status":"SUCCESS","response":"` + "```" + `json\n{\"reply\":\"Tightened bullets for 1 page.\",\"source_content\":\"#set text(font: \\\"New Computer Modern\\\")\\\\n= PRADEEP\\\\n- Rendis in Go\",\"summary\":\"Selected Rendis and tightened bullets.\",\"selected_projects\":[\"Rendis\"]}\n` + "```" + `"}}
EOF
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AGY_BIN", fakeAgy)
	t.Setenv("PLACEMENT_AGENT_MODE", "cold")

	// 1. Test /api/resumes/{id}/assistant SSE
	assistRec := httptest.NewRecorder()
	assistReq := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/resumes/%d/assistant", masterBundle.Resume.ID), bytes.NewBufferString(`{"prompt":"Make it fit 1 page","source_content":"= PRADEEP"}`))
	srv.handleResumeRoutes(assistRec, assistReq)
	if assistRec.Code != http.StatusOK {
		t.Fatalf("expected 200 from /assistant, got %d: %s", assistRec.Code, assistRec.Body.String())
	}
	if !strings.Contains(assistRec.Body.String(), "event: proposal") || !strings.Contains(assistRec.Body.String(), "Tightened bullets") {
		t.Fatalf("expected proposal SSE event, got: %s", assistRec.Body.String())
	}

	msgs, err := srv.repo.ListResumeAssistantMessages(masterBundle.Resume.ID)
	if err != nil || len(msgs) != 2 {
		t.Fatalf("expected 2 persisted assistant messages, got %+v (err=%v)", msgs, err)
	}

	// Mark assistant message applied
	applyRec := httptest.NewRecorder()
	srv.handleResumeRoutes(applyRec, httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/resumes/%d/assistant/%d/apply", masterBundle.Resume.ID, msgs[1].ID), nil))
	if applyRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on apply, got %d", applyRec.Code)
	}

	// 2. Test /api/placements/{id}/tailor-resume SSE
	tailorRec := httptest.NewRecorder()
	tailorReq := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/placements/%d/tailor-resume", placement.ID), bytes.NewBufferString(`{}`))
	srv.handlePlacementByID(tailorRec, tailorReq)
	if tailorRec.Code != http.StatusOK {
		t.Fatalf("expected 200 from /tailor-resume, got %d: %s", tailorRec.Code, tailorRec.Body.String())
	}
	if !strings.Contains(tailorRec.Body.String(), "event: tailored_resume") {
		t.Fatalf("expected tailored_resume SSE event, got: %s", tailorRec.Body.String())
	}

	tailored, err := srv.repo.GetResumeByPlacement(placement.ID)
	if err != nil {
		t.Fatalf("expected placement-linked resume in DB: %v", err)
	}
	if tailored.CompanyName != "Cloudflare" || !strings.Contains(tailored.TailorNotes, "Rendis") {
		t.Fatalf("unexpected tailored resume metadata: %+v", tailored)
	}
}
