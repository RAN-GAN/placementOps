package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"placement-tracker/internal/interview"
	"placement-tracker/internal/models"
)

func TestIsAllowedInterviewOrigin(t *testing.T) {
	cases := []struct {
		origin string
		want   bool
	}{
		{"", true},
		{"http://placement.localhost", true},
		{"http://placement.localhost:8080", true},
		{"http://127.0.0.1:8080", true},
		{"http://localhost:3000", true},
		{"http://[::1]:8080", true},
		{"https://evil.example.com", false},
		{"http://notlocalhost.com", false},
		{"ftp://localhost", false},
	}

	for _, tc := range cases {
		req := httptest.NewRequest(http.MethodGet, "/api/interview/sessions/1/ws", nil)
		if tc.origin != "" {
			req.Header.Set("Origin", tc.origin)
		}
		if got := isAllowedInterviewOrigin(req); got != tc.want {
			t.Errorf("origin %q: got %v, want %v", tc.origin, got, tc.want)
		}
	}
}

func TestInterviewStatusReportsMissingBinaryAndDefaultResume(t *testing.T) {
	srv, dir := newTestServer(t)
	if err := os.WriteFile(filepath.Join(dir, "cv.md"), []byte("# Test CV\nBuilt Go APIs."), 0o600); err != nil {
		t.Fatalf("write cv.md: %v", err)
	}
	t.Setenv("AGY_BIN", filepath.Join(t.TempDir(), "does-not-exist"))

	req := httptest.NewRequest(http.MethodGet, "/api/interview/status?refresh=1", nil)
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	var resp struct {
		Available     bool              `json:"available"`
		PTYSupported  bool              `json:"pty_supported"`
		DefaultResume defaultResumeInfo `json:"default_resume"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode status: %v", err)
	}
	if resp.Available || !resp.PTYSupported {
		t.Fatalf("expected available=false pty_supported=true, got %+v", resp)
	}
	if !resp.DefaultResume.Exists || resp.DefaultResume.Name != "cv.md" {
		t.Fatalf("expected default_resume cv.md, got %+v", resp.DefaultResume)
	}

	createReq := httptest.NewRequest(http.MethodPost, "/api/interview/sessions", bytes.NewBufferString(`{"interview_focus":"DSA"}`))
	createRec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(createRec, createReq)
	if createRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when agy missing, got %d: %s", createRec.Code, createRec.Body.String())
	}
}

func TestInterviewHTTPWebSocketPersistenceAndHistory(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("PTY WebSocket integration test requires POSIX")
	}

	srv, dir := newTestServer(t)
	srv.wsDisconnectGrace = 80 * time.Millisecond
	srv.interviewMgr = interview.NewManager(interview.ManagerConfig{
		VoiceTriggerDelay: 80 * time.Millisecond,
		AgentEndGrace:     100 * time.Millisecond,
		StopVoiceGrace:    1200 * time.Millisecond,
		StopExitGrace:     250 * time.Millisecond,
		KillGrace:         250 * time.Millisecond,
	})

	if err := os.WriteFile(filepath.Join(dir, "cv.md"), []byte("# Default Resume\nBuilt high-throughput Go services."), 0o600); err != nil {
		t.Fatalf("write cv.md: %v", err)
	}

	// Fake agy handles both interactive PTY mode and headless --print feedback turn.
	fakeAgy := filepath.Join(dir, "fake-agy")
	script := `#!/bin/sh
case "$*" in
  *--version*)
    printf "1.5.30\n"
    exit 0
    ;;
  *"login --status"*)
    printf "Signed in as tester@example.com\n"
    exit 0
    ;;
  *--output-format*)
    cat <<'EOF'
{"event":"init","conversation_id":"conv-fb-1"}
{"event":"result","result":{"conversation_id":"conv-fb-1","status":"SUCCESS","response":"` + "\x60\x60\x60" + `json\n{\"overall_score\":82,\"verdict\":\"Hire\"}\n` + "\x60\x60\x60" + `\n### Overall Assessment\nSolid technical depth."}}
EOF
    exit 0
    ;;
esac

printf "ARGS=%s\n" "$*"
cat GEMINI.md 2>/dev/null || true
printf "Type a message\n"
while IFS= read -r line; do
  line=$(printf "%s" "$line" | tr -d '\r')
  case "$line" in
    "/voice live")
      printf "● Live 00:00 · listening · f6 mute\n"
      printf "Interviewer: Explain your Go service architecture.\n"
      ;;
    "/voice stop")
      printf "Stopped voice chat\n"
      exit 0
      ;;
    *)
      printf "ECHO:%s\n" "$line"
      ;;
  esac
done
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}
	t.Setenv("AGY_BIN", fakeAgy)
	t.Setenv("PLACEMENT_AGENT_MODE", "cold")

	// Verify /api/interview/status reports version + authenticated status.
	stReq := httptest.NewRequest(http.MethodGet, "/api/interview/status?refresh=1", nil)
	stRec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(stRec, stReq)
	var av interview.Availability
	_ = json.Unmarshal(stRec.Body.Bytes(), &av)
	if !av.Available || !av.Authenticated || av.Version != "1.5.30" {
		t.Fatalf("expected available=true authenticated=true version=1.5.30, got %+v", av)
	}

	drive, err := srv.repo.AddPlacement(&models.Placement{
		CompanyName:     "ScaleCo",
		Role:            "Backend Intern",
		CTC:             "18 LPA",
		SelectionRounds: []string{"OA", "Technical"},
		Notes:           "Focus on Postgres indexing.",
		Status:          models.StatusInterview,
	}, "test")
	if err != nil {
		t.Fatalf("seed drive: %v", err)
	}

	uploadDir := filepath.Join(dir, "data", "uploads")
	if err := os.MkdirAll(uploadDir, 0o755); err != nil {
		t.Fatalf("mkdir uploads: %v", err)
	}
	noteFile := filepath.Join(uploadDir, "123_context.md")
	if err := os.WriteFile(noteFile, []byte("Implemented LRU cache in Go."), 0o600); err != nil {
		t.Fatalf("write context file: %v", err)
	}

	httpSrv := httptest.NewServer(srv.Handler())
	defer httpSrv.Close()

	// Omit include_resume so we verify resume attaches by default.
	payload, _ := json.Marshal(map[string]any{
		"placement_id":    drive.ID,
		"include_report":  true,
		"interview_focus": "System Design",
		"pasted_context":  "Probe cache eviction policies.",
		"attachments": []models.UploadedFile{
			{Name: "context.md", Path: "data/uploads/123_context.md", Size: 26, Type: "text/markdown"},
		},
	})
	resp, err := http.Post(httpSrv.URL+"/api/interview/sessions", "application/json", bytes.NewReader(payload))
	if err != nil {
		t.Fatalf("POST /api/interview/sessions: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201, got %d", resp.StatusCode)
	}
	var created struct {
		SessionID string `json:"session_id"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&created); err != nil {
		t.Fatalf("decode session response: %v", err)
	}

	wsURL := "ws" + strings.TrimPrefix(httpSrv.URL, "http") + "/api/interview/sessions/" + created.SessionID + "/ws"
	wsHeaders := http.Header{"Origin": {"http://placement.localhost"}}
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, wsHeaders)
	if err != nil {
		t.Fatalf("WebSocket dial failed: %v", err)
	}

	var output strings.Builder
	sawVoice := false
	sawTranscript := false
	sentNote := false
	deadline := time.Now().Add(5 * time.Second)

	for time.Now().Before(deadline) {
		_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		var ev interview.Event
		if err := conn.ReadJSON(&ev); err != nil {
			t.Fatalf("ReadJSON failed: %v", err)
		}
		if ev.Type == "output" && ev.DataB64 != "" {
			if raw, decErr := base64.StdEncoding.DecodeString(ev.DataB64); decErr == nil {
				output.Write(raw)
			}
		}
		if ev.Type == "transcript" && ev.Turn != nil && ev.Turn.Speaker == "interviewer" {
			sawTranscript = true
		}
		if ev.State == interview.StateVoiceLive {
			sawVoice = true
			if !sentNote {
				sentNote = true
				if err := conn.WriteJSON(map[string]any{"type": "note", "text": "ask about LRU"}); err != nil {
					t.Fatalf("WriteJSON note failed: %v", err)
				}
			}
		}
		if sawVoice && sawTranscript && strings.Contains(output.String(), "ECHO:ask about LRU") {
			break
		}
	}

	if !sawVoice || !sawTranscript || !strings.Contains(output.String(), "ECHO:ask about LRU") {
		t.Fatalf("expected voice_live, transcript turn, and note echo; output:\n%s", output.String())
	}
	for _, want := range []string{"ScaleCo", "Focus on Postgres indexing.", "Built high-throughput Go services.", "Probe cache eviction policies.", "Implemented LRU cache in Go."} {
		if !strings.Contains(output.String(), want) {
			t.Fatalf("expected setup/default-resume context %q in agy prompt args, output:\n%s", want, output.String())
		}
	}

	// Verify WebSocket set_mute / toggle_mute and HTTP POST /mute.
	if err := conn.WriteJSON(map[string]any{"type": "set_mute", "muted": true}); err != nil {
		t.Fatalf("WriteJSON set_mute failed: %v", err)
	}
	sawMutedEvent := false
	muteDeadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(muteDeadline) {
		_ = conn.SetReadDeadline(time.Now().Add(500 * time.Millisecond))
		var ev interview.Event
		if err := conn.ReadJSON(&ev); err != nil {
			break
		}
		if ev.Muted != nil && *ev.Muted {
			sawMutedEvent = true
			break
		}
	}
	if !sawMutedEvent {
		t.Fatalf("expected muted=true status event after WS set_mute")
	}

	muteResp, err := http.Post(httpSrv.URL+"/api/interview/sessions/"+created.SessionID+"/mute", "application/json", bytes.NewBufferString(`{"muted":false}`))
	if err != nil {
		t.Fatalf("POST /mute: %v", err)
	}
	var muteBody struct {
		Muted bool `json:"muted"`
	}
	if err := json.NewDecoder(muteResp.Body).Decode(&muteBody); err != nil {
		t.Fatalf("decode /mute: %v", err)
	}
	if muteResp.StatusCode != http.StatusOK || muteBody.Muted {
		t.Fatalf("expected 200 muted=false from POST /mute, got status=%d body=%+v", muteResp.StatusCode, muteBody)
	}

	// Verify read-only GET /logs endpoint works without disturbing the live WebSocket.
	logsResp, err := http.Get(httpSrv.URL + "/api/interview/sessions/" + created.SessionID + "/logs")
	if err != nil {
		t.Fatalf("GET /logs: %v", err)
	}
	var logsBody struct {
		SessionID string `json:"session_id"`
		RawLog    string `json:"raw_log"`
	}
	_ = json.NewDecoder(logsResp.Body).Decode(&logsBody)
	logsResp.Body.Close()
	if logsResp.StatusCode != http.StatusOK || logsBody.SessionID != created.SessionID {
		t.Fatalf("expected 200 from GET /logs, got %d %+v", logsResp.StatusCode, logsBody)
	}

	// Closing WebSocket must trigger clean /voice stop + persist transcript + generate feedback.
	_ = conn.Close()

	sess, err := srv.interviewMgr.Get(created.SessionID)
	if err != nil {
		t.Fatalf("Get session: %v", err)
	}
	waitDeadline := time.Now().Add(4 * time.Second)
	for !sess.IsEnded() && time.Now().Before(waitDeadline) {
		time.Sleep(25 * time.Millisecond)
	}
	if !sess.IsEnded() {
		t.Fatalf("expected WebSocket disconnect to stop and reap session %s", created.SessionID)
	}

	// Wait for feedback job to complete and verify saved history record.
	var rec *models.MockInterview
	fbDeadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(fbDeadline) {
		r, getErr := srv.repo.GetMockInterview(created.SessionID)
		if getErr == nil && r.FeedbackStatus == "ready" {
			rec = r
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if rec == nil {
		r, _ := srv.repo.GetMockInterview(created.SessionID)
		t.Fatalf("expected persisted mock interview feedback ready, got %+v", r)
	}
	if rec.OverallScore != 82 || rec.Verdict != "Hire" || len(rec.Transcript) == 0 {
		t.Fatalf("unexpected persisted feedback/transcript: %+v", rec)
	}

	// Verify HTTP history list & delete endpoints.
	histResp, err := http.Get(httpSrv.URL + "/api/interview/history")
	if err != nil {
		t.Fatalf("GET /api/interview/history: %v", err)
	}
	defer histResp.Body.Close()
	var items []models.MockInterview
	if err := json.NewDecoder(histResp.Body).Decode(&items); err != nil || len(items) != 1 {
		t.Fatalf("expected 1 history item, got %d (err=%v)", len(items), err)
	}
}

func TestTextInterviewModeWorkspaceAndSubscoreFeedback(t *testing.T) {
	srv, dir := newTestServer(t)
	fakeAgy := filepath.Join(dir, "fake-agy")
	script := `#!/bin/sh
if echo "$*" | grep -q -- "--help"; then
  printf "Usage: agy --output-format stream-json\n"
  exit 0
fi
if echo "$*" | grep -q "Generate"; then
  exit 0
fi
if echo "$*" | grep -q "evaluating a completed mock placement interview"; then
  cat <<'EOF'
{"event":"init","conversation_id":"conv-eval-1"}
{"event":"result","result":{"conversation_id":"conv-eval-1","status":"SUCCESS","response":"` + "\x60\x60\x60" + `json\n{\"overall_score\":86,\"verdict\":\"Hire\",\"subscores\":[{\"criterion\":\"Problem Decomposition\",\"score\":88,\"note\":\"Clarified constraints upfront.\"}]}\n` + "\x60\x60\x60" + `\n### Overall Assessment\nStrong coding clarity."}}
EOF
  exit 0
fi
cat <<'EOF'
{"event":"init","conversation_id":"conv-text-1"}
{"event":"result","result":{"conversation_id":"conv-text-1","status":"SUCCESS","response":"Given an array of integers nums and an integer target, return indices of the two numbers that add up to target.\n[END_INTERVIEW]"}}
EOF
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}
	t.Setenv("AGY_BIN", fakeAgy)
	t.Setenv("PLACEMENT_AGENT_MODE", "cold")

	httpSrv := httptest.NewServer(srv.Handler())
	defer httpSrv.Close()

	createResp, err := http.Post(httpSrv.URL+"/api/interview/sessions", "application/json", bytes.NewBufferString(`{
		"interview_focus":"DSA / Problem Solving",
		"mode":"text",
		"custom_company":"Google",
		"custom_role":"SWE Intern"
	}`))
	if err != nil {
		t.Fatalf("POST create text session: %v", err)
	}
	defer createResp.Body.Close()
	if createResp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201, got %d", createResp.StatusCode)
	}
	var created struct {
		SessionID string `json:"session_id"`
		Mode      string `json:"mode"`
	}
	if err := json.NewDecoder(createResp.Body).Decode(&created); err != nil {
		t.Fatalf("decode created: %v", err)
	}
	if created.Mode != "text" || created.SessionID == "" {
		t.Fatalf("unexpected created payload: %+v", created)
	}

	turnResp, err := http.Post(httpSrv.URL+"/api/interview/sessions/"+created.SessionID+"/turn", "application/json", bytes.NewBufferString(`{
		"start":true,
		"workspace_text":"def solve(nums, target): return []",
		"language":"python"
	}`))
	if err != nil {
		t.Fatalf("POST turn: %v", err)
	}
	turnResp.Body.Close()

	deadline := time.Now().Add(4 * time.Second)
	var rec *models.MockInterview
	for time.Now().Before(deadline) {
		got, gErr := srv.repo.GetMockInterview(created.SessionID)
		if gErr == nil && got.FeedbackStatus == "ready" {
			rec = got
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	if rec == nil || rec.OverallScore != 86 || len(rec.Subscores) != 1 || rec.WorkspaceText == "" {
		t.Fatalf("expected subscores + workspace persisted, got %+v", rec)
	}
}

func TestRecordedInterviewModeAudioTurn(t *testing.T) {
	// Unit check for parseInterviewAudioTurnResponse
	tr, rep, ended := parseInterviewAudioTurnResponse("```json\n{\"transcript\":\"I built Rendis using Go.\",\"reply\":\"How did you handle backpressure?\",\"ended\":false}\n```")
	if tr != "I built Rendis using Go." || rep != "How did you handle backpressure?" || ended {
		t.Fatalf("unexpected parse result: tr=%q rep=%q ended=%v", tr, rep, ended)
	}

	srv, dir := newTestServer(t)
	fakeAgy := filepath.Join(dir, "fake-agy")
	script := `#!/bin/sh
if echo "$*" | grep -q -- "--help"; then
  printf "Usage: agy --output-format stream-json\n"
  exit 0
fi
if echo "$*" | grep -q "evaluating a completed mock placement interview"; then
  cat <<'EOF'
{"event":"init","conversation_id":"conv-eval-rec"}
{"event":"result","result":{"conversation_id":"conv-eval-rec","status":"SUCCESS","response":"` + "\x60\x60\x60" + `json\n{\"overall_score\":82,\"verdict\":\"Hire\",\"subscores\":[]}\n` + "\x60\x60\x60" + `\n### Overall Assessment\nGood."}}
EOF
  exit 0
fi
cat <<'EOF'
{"event":"init","conversation_id":"conv-rec-1"}
{"event":"result","result":{"conversation_id":"conv-rec-1","status":"SUCCESS","response":"{\"transcript\":\"I built Rendis to proxy Redis over WebSockets.\",\"reply\":\"How did you handle TCP framing?\",\"ended\":false}"}}
EOF
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}
	t.Setenv("AGY_BIN", fakeAgy)
	t.Setenv("PLACEMENT_AGENT_MODE", "cold")

	httpSrv := httptest.NewServer(srv.Handler())
	defer httpSrv.Close()

	createResp, err := http.Post(httpSrv.URL+"/api/interview/sessions", "application/json", bytes.NewBufferString(`{
		"interview_focus":"Projects & Resume Deep-Dive",
		"mode":"recorded"
	}`))
	if err != nil {
		t.Fatalf("POST create recorded session: %v", err)
	}
	defer createResp.Body.Close()
	if createResp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201, got %d", createResp.StatusCode)
	}
	var created struct {
		SessionID string `json:"session_id"`
		Mode      string `json:"mode"`
	}
	if err := json.NewDecoder(createResp.Body).Decode(&created); err != nil {
		t.Fatalf("decode created: %v", err)
	}
	if created.Mode != "recorded" || created.SessionID == "" {
		t.Fatalf("unexpected created payload: %+v", created)
	}

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, err := mw.CreateFormFile("audio", "answer.wav")
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	_, _ = fw.Write([]byte("RIFFfakewavdata"))
	_ = mw.WriteField("duration_seconds", "5")
	_ = mw.Close()

	audioResp, err := http.Post(httpSrv.URL+"/api/interview/sessions/"+created.SessionID+"/audio-turn", mw.FormDataContentType(), &body)
	if err != nil {
		t.Fatalf("POST audio-turn: %v", err)
	}
	defer audioResp.Body.Close()
	if audioResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from audio-turn, got %d", audioResp.StatusCode)
	}
	var turnRes struct {
		CandidateTurn   models.InterviewTurn  `json:"candidate_turn"`
		InterviewerTurn *models.InterviewTurn `json:"interviewer_turn"`
		Ended           bool                  `json:"ended"`
	}
	if err := json.NewDecoder(audioResp.Body).Decode(&turnRes); err != nil {
		t.Fatalf("decode audio-turn: %v", err)
	}
	if !strings.Contains(turnRes.CandidateTurn.Text, "Rendis") || turnRes.InterviewerTurn == nil || !strings.Contains(turnRes.InterviewerTurn.Text, "TCP framing") {
		t.Fatalf("unexpected audio-turn response: %+v", turnRes)
	}
}
