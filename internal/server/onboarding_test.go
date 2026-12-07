package server

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"placement-tracker/internal/db"
)

func newTestServer(t *testing.T) (*Server, string) {
	t.Helper()
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "placements.db")
	database, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })

	repo := db.NewRepository(database, dir)
	srv := NewServer(repo, filepath.Join(dir, "profile.json"), "127.0.0.1", 0)
	t.Cleanup(func() { srv.Close() })
	return srv, dir
}

func TestOnboardingStatusMissingAndConfiguredProfile(t *testing.T) {
	srv, dir := newTestServer(t)

	// 1. Missing profile.json
	req := httptest.NewRequest(http.MethodGet, "/api/onboarding/status", nil)
	rec := httptest.NewRecorder()
	srv.handleOnboardingStatus(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var payload map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode status: %v", err)
	}
	if payload["profile_exists"] != false || payload["profile_complete"] != false {
		t.Fatalf("expected unconfigured profile status, got %#v", payload)
	}

	// 2. Placeholder template profile.json -> exists=true, complete=false
	placeholder := `{"name":"Your Name","education":{"college":"Your College","degree":"B.Tech","branch":"CSE","graduation_year":2027,"cgpa":0},"skills":{"languages":["Go"]}}`
	if err := os.WriteFile(filepath.Join(dir, "profile.json"), []byte(placeholder), 0644); err != nil {
		t.Fatal(err)
	}
	rec2 := httptest.NewRecorder()
	srv.handleOnboardingStatus(rec2, httptest.NewRequest(http.MethodGet, "/api/onboarding/status", nil))
	var payload2 map[string]any
	_ = json.Unmarshal(rec2.Body.Bytes(), &payload2)
	if payload2["profile_exists"] != true || payload2["profile_complete"] != false {
		t.Fatalf("expected placeholder profile to be marked incomplete, got %#v", payload2)
	}

	// 3. Configured profile.json -> exists=true, complete=true
	complete := `{"name":"Asha Rao","linkedin":"https://linkedin.com/in/asha","education":{"college":"NIT","degree":"B.Tech","branch":"CSE","graduation_year":2027,"cgpa":8.5,"active_backlogs":0},"skills":{"languages":["Go"]}}`
	if err := os.WriteFile(filepath.Join(dir, "profile.json"), []byte(complete), 0644); err != nil {
		t.Fatal(err)
	}
	rec3 := httptest.NewRecorder()
	srv.handleOnboardingStatus(rec3, httptest.NewRequest(http.MethodGet, "/api/onboarding/status", nil))
	var payload3 map[string]any
	_ = json.Unmarshal(rec3.Body.Bytes(), &payload3)
	if payload3["profile_exists"] != true || payload3["profile_complete"] != true {
		t.Fatalf("expected configured profile to be complete, got %#v", payload3)
	}
}

func TestProfileResumeUploadServeAndDelete(t *testing.T) {
	srv, dir := newTestServer(t)

	// Seed an existing profile.json so upload attaches resume metadata to it.
	if err := os.WriteFile(filepath.Join(dir, "profile.json"), []byte(`{"name":"Asha","education":{"college":"NIT","degree":"B.Tech","branch":"CSE","graduation_year":2027,"cgpa":8.5},"skills":{"languages":["Go"]}}`), 0644); err != nil {
		t.Fatal(err)
	}

	// Reject unsupported extension.
	var badBuf bytes.Buffer
	badW := multipart.NewWriter(&badBuf)
	fwBad, _ := badW.CreateFormFile("file", "malware.exe")
	_, _ = io.WriteString(fwBad, "nope")
	_ = badW.Close()
	badReq := httptest.NewRequest(http.MethodPost, "/api/profile/resume", &badBuf)
	badReq.Header.Set("Content-Type", badW.FormDataContentType())
	badRec := httptest.NewRecorder()
	srv.handleProfileResume(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for .exe resume, got %d", badRec.Code)
	}

	// Upload valid markdown resume.
	var okBuf bytes.Buffer
	okW := multipart.NewWriter(&okBuf)
	fw, _ := okW.CreateFormFile("file", "asha_resume.md")
	_, _ = io.WriteString(fw, "# Asha Rao\nSkills: Go, PostgreSQL")
	_ = okW.Close()
	okReq := httptest.NewRequest(http.MethodPost, "/api/profile/resume", &okBuf)
	okReq.Header.Set("Content-Type", okW.FormDataContentType())
	okRec := httptest.NewRecorder()
	srv.handleProfileResume(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on valid resume upload, got %d: %s", okRec.Code, okRec.Body.String())
	}

	var meta map[string]any
	if err := json.Unmarshal(okRec.Body.Bytes(), &meta); err != nil {
		t.Fatalf("decode upload response: %v", err)
	}
	relPath, _ := meta["path"].(string)
	if !strings.HasPrefix(relPath, "data/uploads/resumes/") {
		t.Fatalf("expected resume under data/uploads/resumes/, got %q", relPath)
	}

	// Serve saved resume.
	getRec := httptest.NewRecorder()
	srv.handleProfileResume(getRec, httptest.NewRequest(http.MethodGet, "/api/profile/resume", nil))
	if getRec.Code != http.StatusOK || !strings.Contains(getRec.Body.String(), "Asha Rao") {
		t.Fatalf("expected served resume body, got %d (%s)", getRec.Code, getRec.Body.String())
	}

	// Reject path traversal on GET.
	travRec := httptest.NewRecorder()
	srv.handleProfileResume(travRec, httptest.NewRequest(http.MethodGet, "/api/profile/resume?path=../../etc/passwd", nil))
	if travRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on path traversal, got %d", travRec.Code)
	}

	// Delete saved resume.
	delRec := httptest.NewRecorder()
	srv.handleProfileResume(delRec, httptest.NewRequest(http.MethodDelete, "/api/profile/resume", nil))
	if delRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on delete, got %d", delRec.Code)
	}
	getAfter := httptest.NewRecorder()
	srv.handleProfileResume(getAfter, httptest.NewRequest(http.MethodGet, "/api/profile/resume", nil))
	if getAfter.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after delete, got %d", getAfter.Code)
	}
}

func TestExtractParsedProfilePayloadAndMissingFields(t *testing.T) {
	reply := `Here is what I extracted from the resume:

` + "```json" + `
{
  "profile": {
    "name": "Rohan Kumar",
    "email": "rohan@example.com",
    "linkedin": "",
    "education": {
      "college": "PSG Tech",
      "degree": "B.Tech",
      "branch": "CSE",
      "cgpa": 8.4,
      "graduation_year": 2027
    },
    "skills": {
      "languages": ["Go", "Python"]
    },
    "projects": [
      { "title": "Distributed KV {Store}", "tech_stack": ["Go"], "description": "Built Raft KV" }
    ]
  },
  "missing_fields": ["education.active_backlogs"],
  "extraction_notes": ["10th/12th percentages were not listed on the resume."]
}
` + "```"

	profile, missing, notes, err := extractParsedProfilePayload(reply)
	if err != nil {
		t.Fatalf("unexpected parse error: %v", err)
	}
	if profile["name"] != "Rohan Kumar" {
		t.Fatalf("unexpected name: %#v", profile["name"])
	}
	if len(notes) != 1 {
		t.Fatalf("expected 1 extraction note, got %#v", notes)
	}
	combined := mergeStringSets(computeMissingProfileFields(profile), missing)
	if !slices.Contains(combined, "linkedin") || !slices.Contains(combined, "education.tenth_percentage") || !slices.Contains(combined, "education.active_backlogs") {
		t.Fatalf("expected missing fields to include linkedin, tenth_percentage, active_backlogs; got %#v", combined)
	}
}
