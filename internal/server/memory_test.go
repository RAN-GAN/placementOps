package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"placement-tracker/internal/models"
)

func TestMemoryEndpointsCRUDAndExtraction(t *testing.T) {
	srv, dir := newTestServer(t)
	fakeAgy := filepath.Join(dir, "fake-agy")
	script := `#!/bin/sh
if echo "$*" | grep -q -- "--help"; then
  printf "Usage: agy --output-format stream-json\n"
  exit 0
fi
if echo "$*" | grep -q "Candidate Memory Extractor"; then
  cat <<'EOF'
{"event":"init","conversation_id":"conv-mem-1"}
{"event":"result","result":{"conversation_id":"conv-mem-1","status":"SUCCESS","response":"` + "\x60\x60\x60" + `json\n{\"memories\":[{\"matched_existing_id\":\"\",\"category\":\"project\",\"subject\":\"PulseCache\",\"summary\":\"Built a distributed LRU cache in Go with Raft consensus.\",\"details\":{\"tech_stack\":[\"Go\",\"Raft\"],\"architecture\":\"3-node Raft cluster with consistent hashing\",\"user_ownership\":\"Designed Raft state machine\",\"metrics\":[\"50k ops/s\"],\"trade_offs\":[\"Chose CP over AP for strong reads\"],\"bugs_or_challenges\":[\"Leader election storm under packet loss\"]},\"weak_spots\":[\"Did not quantify snapshot recovery time\"],\"follow_ups\":[\"How do you bound Raft log growth during snapshotting?\"]}]}\n` + "\x60\x60\x60" + `"}}
EOF
  exit 0
fi
printf '{"event":"init","conversation_id":"conv-default"}\n{"event":"result","result":{"conversation_id":"conv-default","status":"SUCCESS","response":"ok"}}\n'
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}
	t.Setenv("AGY_BIN", fakeAgy)
	t.Setenv("PLACEMENT_AGENT_MODE", "cold")

	httpSrv := httptest.NewServer(srv.Handler())
	defer httpSrv.Close()

	// 1. Seed a completed mock interview transcript
	iv := &models.MockInterview{
		ID:             "iv-mem-extract-1",
		CompanyName:    "Acme",
		Role:           "Backend SWE",
		InterviewFocus: "Projects & Resume Deep-Dive",
		Status:         "completed",
		StartedAt:      time.Now().UTC(),
		Transcript: []models.InterviewTurn{
			{Seq: 1, Speaker: "interviewer", Text: "Tell me about your main systems project."},
			{Seq: 2, Speaker: "candidate", Text: "I built PulseCache in Go using a 3-node Raft cluster and consistent hashing handling 50k ops per second, and fixed a leader election storm."},
		},
	}
	if err := srv.repo.CreateMockInterview(iv); err != nil {
		t.Fatalf("CreateMockInterview: %v", err)
	}
	if err := srv.repo.UpdateMockInterviewSession(iv.ID, "completed", "user_stopped", nil, 120, iv.Transcript, ""); err != nil {
		t.Fatalf("UpdateMockInterviewSession: %v", err)
	}

	// 2. Extract memories via POST /api/memory/extract
	extResp, err := http.Post(httpSrv.URL+"/api/memory/extract", "application/json", bytes.NewBufferString(`{
		"source_type":"mock_interview",
		"source_id":"iv-mem-extract-1"
	}`))
	if err != nil {
		t.Fatalf("POST /api/memory/extract: %v", err)
	}
	defer extResp.Body.Close()
	if extResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 extract, got %d", extResp.StatusCode)
	}
	var extBody struct {
		Count     int                      `json:"count"`
		Extracted []models.CandidateMemory `json:"extracted"`
		Stats     models.MemoryStats       `json:"stats"`
	}
	if err := json.NewDecoder(extResp.Body).Decode(&extBody); err != nil {
		t.Fatalf("decode extract: %v", err)
	}
	if extBody.Count != 1 || extBody.Extracted[0].Subject != "PulseCache" || extBody.Stats.Projects != 1 {
		t.Fatalf("unexpected extract result: %+v", extBody)
	}
	memID := extBody.Extracted[0].ID

	// 3. PUT /api/memory/{id} to pin and edit
	putReq, _ := http.NewRequest(http.MethodPut, httpSrv.URL+"/api/memory/"+memID, bytes.NewBufferString(`{
		"category":"project",
		"subject":"PulseCache",
		"summary":"Built a distributed LRU cache in Go with Raft consensus and snapshots.",
		"details":{"tech_stack":["Go","Raft","gRPC"]},
		"follow_ups":["How do you bound Raft log growth?"],
		"weak_spots":[],
		"pinned":true
	}`))
	putReq.Header.Set("Content-Type", "application/json")
	putResp, err := http.DefaultClient.Do(putReq)
	if err != nil || putResp.StatusCode != http.StatusOK {
		t.Fatalf("PUT memory failed: err=%v status=%v", err, putResp)
	}
	putResp.Body.Close()

	// 4. GET /api/memory?q=gRPC
	getResp, err := http.Get(httpSrv.URL + "/api/memory?q=gRPC")
	if err != nil {
		t.Fatalf("GET /api/memory: %v", err)
	}
	defer getResp.Body.Close()
	var listBody struct {
		Memories []models.CandidateMemory `json:"memories"`
		Stats    models.MemoryStats       `json:"stats"`
	}
	if err := json.NewDecoder(getResp.Body).Decode(&listBody); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if len(listBody.Memories) != 1 || !listBody.Memories[0].Pinned {
		t.Fatalf("expected pinned PulseCache in search results, got %+v", listBody)
	}

	// 5. DELETE /api/memory/{id}
	delReq, _ := http.NewRequest(http.MethodDelete, httpSrv.URL+"/api/memory/"+memID, nil)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil || delResp.StatusCode != http.StatusOK {
		t.Fatalf("DELETE memory failed: err=%v status=%v", err, delResp)
	}
	delResp.Body.Close()
}

func TestLoadInterviewProfileSummaryNestedProjectsAndExperience(t *testing.T) {
	srv, _ := newTestServer(t)
	profileJSON := `{
		"name": "Aarav",
		"education": {
			"degree": "B.Tech in CSE",
			"branch": "Computer Science",
			"graduation_year": 2027,
			"cgpa": 8.9
		},
		"skills": {
			"languages": ["Go", "Python"],
			"databases": ["PostgreSQL", "Redis"]
		},
		"projects": [
			{
				"title": "PulseCache",
				"tech_stack": ["Go", "Raft"],
				"description": "Distributed cache with Raft"
			}
		],
		"experience": [
			{
				"role": "Backend Intern",
				"company": "FinCo",
				"duration": "May 2026 - Jul 2026",
				"description": "Optimized settlement queries by 40%"
			}
		]
	}`
	if err := os.WriteFile(srv.profilePath, []byte(profileJSON), 0o600); err != nil {
		t.Fatalf("write profile.json: %v", err)
	}

	summary := srv.loadInterviewProfileSummary()
	for _, want := range []string{"Aarav", "B.Tech in CSE", "8.90", "Go, Python", "PulseCache", "Backend Intern at FinCo"} {
		if !strings.Contains(summary, want) {
			t.Fatalf("expected %q in profile summary:\n%s", want, summary)
		}
	}
}

func TestMidSessionMemoryPinTextInterviewAndPractice(t *testing.T) {
	srv, dir := newTestServer(t)
	fakeAgy := filepath.Join(dir, "fake-agy")
	script := `#!/bin/sh
if echo "$*" | grep -q -- "--help"; then
  printf "Usage: agy --output-format stream-json\n"
  exit 0
fi
cat <<'EOF'
{"event":"init","conversation_id":"conv-warm-1"}
{"event":"result","result":{"conversation_id":"conv-warm-1","status":"SUCCESS","response":"Tell me how you bounded Raft log growth."}}
EOF
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}
	t.Setenv("AGY_BIN", fakeAgy)
	t.Setenv("PLACEMENT_AGENT_MODE", "cold")

	httpSrv := httptest.NewServer(srv.Handler())
	defer httpSrv.Close()

	// Create text interview session
	createResp, err := http.Post(httpSrv.URL+"/api/interview/sessions", "application/json", bytes.NewBufferString(`{
		"interview_focus":"Projects & Resume Deep-Dive",
		"mode":"text"
	}`))
	if err != nil || createResp.StatusCode != http.StatusCreated {
		t.Fatalf("create text interview failed: %v", err)
	}
	var created struct {
		SessionID string `json:"session_id"`
	}
	_ = json.NewDecoder(createResp.Body).Decode(&created)
	createResp.Body.Close()

	// Pin a memory mid-session
	pinResp, err := http.Post(httpSrv.URL+"/api/interview/sessions/"+created.SessionID+"/memory", "application/json", bytes.NewBufferString(`{
		"category":"project",
		"subject":"PulseCache",
		"text":"Uses Raft snapshots every 10k log entries.",
		"remind_agent":true
	}`))
	if err != nil || pinResp.StatusCode != http.StatusOK {
		t.Fatalf("pin interview memory failed: err=%v resp=%v", err, pinResp)
	}
	pinResp.Body.Close()

	// Create practice session & pin memory mid-session
	prResp, err := http.Post(httpSrv.URL+"/api/practice/sessions", "application/json", bytes.NewBufferString(`{
		"module_id":"communication",
		"activity_type":"technical_clarity",
		"mode":"voice",
		"prefer_recorded":true,
		"topic":"Explain PulseCache to a PM"
	}`))
	if err != nil || prResp.StatusCode != http.StatusCreated {
		t.Fatalf("create practice session failed: %v", err)
	}
	var prCreated struct {
		Session models.PracticeSession `json:"session"`
	}
	_ = json.NewDecoder(prResp.Body).Decode(&prCreated)
	prResp.Body.Close()

	prPinResp, err := http.Post(httpSrv.URL+"/api/practice/sessions/"+prCreated.Session.ID+"/memory", "application/json", bytes.NewBufferString(`{
		"category":"project",
		"subject":"PulseCache",
		"text":"Cut p99 latency from 45ms to 6ms."
	}`))
	if err != nil || prPinResp.StatusCode != http.StatusOK {
		t.Fatalf("pin practice memory failed: err=%v resp=%v", err, prPinResp)
	}
	prPinResp.Body.Close()

	mems, err := srv.repo.ListMemories("project", "PulseCache", false, false, 10)
	if err != nil || len(mems) != 1 || !strings.Contains(mems[0].Summary, "45ms to 6ms") {
		t.Fatalf("expected merged PulseCache memory across sessions, got %+v (err=%v)", mems, err)
	}
}
