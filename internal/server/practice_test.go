package server

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"placement-tracker/internal/models"
)

func TestConvertVoiceTurnsSplitsMultiSpeakerGD(t *testing.T) {
	turns := convertVoiceTurnsToPracticeWithBrief(models.ModuleGroupDiscussion, []models.InterviewTurn{
		{
			Speaker:   "interviewer",
			Text:      "[Moderator] Welcome everyone to the GD.\n[Ananya] Data shows remote onboarding cuts ramp speed by 18%.\n[Rohan] Sure, but async handoffs stall juniors.",
			Timestamp: 100,
		},
		{
			Speaker:   "candidate",
			Text:      "I agree with pairing hybrid sprints with explicit buddy reviews.",
			Timestamp: 200,
		},
	}, nil)

	if len(turns) != 4 {
		t.Fatalf("expected 4 split turns (Moderator, Ananya, Rohan, You), got %d: %+v", len(turns), turns)
	}
	if turns[0].Label != "Moderator" || turns[1].Label != "Ananya" || turns[2].Label != "Rohan" || turns[3].Speaker != "candidate" {
		t.Fatalf("unexpected speaker labels: %+v", turns)
	}
	if strings.Contains(turns[1].Text, "[Rohan]") {
		t.Fatalf("second speaker tag leaked into Ananya turn: %q", turns[1].Text)
	}
}

func TestExtractDocxText(t *testing.T) {
	docxPath := filepath.Join(t.TempDir(), "resume.docx")
	f, err := os.Create(docxPath)
	if err != nil {
		t.Fatalf("create docx: %v", err)
	}
	zw := zip.NewWriter(f)
	w, err := zw.Create("word/document.xml")
	if err != nil {
		t.Fatalf("create zip entry: %v", err)
	}
	_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><w:document><w:body><w:p><w:r><w:t>Built Go APIs</w:t></w:r></w:p><w:p><w:r><w:t>Reduced p99 latency by 40%</w:t></w:r></w:p></w:body></w:document>`))
	_ = zw.Close()
	_ = f.Close()

	got := extractTextFromPath(docxPath)
	if !strings.Contains(got, "Built Go APIs") || !strings.Contains(got, "Reduced p99 latency by 40%") {
		t.Fatalf("unexpected extracted docx text: %q", got)
	}
}

func TestPracticePromptBriefsAndWarmConversationID(t *testing.T) {
	srv, dir := newTestServer(t)
	fakeAgy := filepath.Join(dir, "fake-agy")
	script := `#!/bin/sh
if echo "$*" | grep -q -- "--help"; then
  printf "Usage: agy --output-format stream-json\n"
  exit 0
fi
if echo "$*" | grep -q "scenario dossiers"; then
  cat <<'EOF'
{"event":"init","conversation_id":"conv-gen-1"}
{"event":"result","result":{"conversation_id":"conv-gen-1","status":"SUCCESS","response":"` + "\x60\x60\x60" + `json\n{\"briefs\":[{\"title\":\"API deprecation pushback\",\"setting\":\"Partner team still uses v1 3 days before sunset.\",\"persona_name\":\"Meera Shah\",\"persona_role\":\"PM Lead\",\"candidate_role\":\"Platform Intern\",\"stakes\":\"SLA breach risk\",\"constraints\":[\"No deadline extension\"],\"opening_line\":\"We cannot migrate off v1 by Friday—what is your plan?\"}]}\n` + "\x60\x60\x60" + `"}}
EOF
  exit 0
fi
cat <<'EOF'
{"event":"init","conversation_id":"conv-practice-warm-42"}
{"event":"result","result":{"conversation_id":"conv-practice-warm-42","status":"SUCCESS","response":"That sounds risky unless we provide a migration shim. Walk me through the exact steps."}}
EOF
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}
	t.Setenv("AGY_BIN", fakeAgy)
	t.Setenv("PLACEMENT_AGENT_MODE", "cold")

	httpSrv := httptest.NewServer(srv.Handler())
	defer httpSrv.Close()

	// 1. Default /api/practice/prompt returns structured briefs immediately from the pre-generated bank (without invoking agy)
	bankResp, err := http.Post(httpSrv.URL+"/api/practice/prompt", "application/json", bytes.NewBufferString(`{
		"module_id":"teamwork",
		"activity_type":"cross_team_collab",
		"count":3
	}`))
	if err != nil {
		t.Fatalf("POST /api/practice/prompt (bank): %v", err)
	}
	defer bankResp.Body.Close()
	if bankResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from bank prompt, got %d", bankResp.StatusCode)
	}
	var bankData struct {
		Topics []string               `json:"topics"`
		Briefs []models.PracticeBrief `json:"briefs"`
	}
	if err := json.NewDecoder(bankResp.Body).Decode(&bankData); err != nil {
		t.Fatalf("decode bank prompt response: %v", err)
	}
	if len(bankData.Briefs) != 3 || bankData.Briefs[0].Title == "" || bankData.Briefs[0].OpeningLine == "" {
		t.Fatalf("expected 3 structured briefs from bank, got %+v", bankData)
	}

	// 2. Custom prompt_context /api/practice/prompt routes to agent generation
	pResp, err := http.Post(httpSrv.URL+"/api/practice/prompt", "application/json", bytes.NewBufferString(`{
		"module_id":"teamwork",
		"activity_type":"cross_team_collab",
		"prompt_context":"Partner team using deprecated API",
		"count":1
	}`))
	if err != nil {
		t.Fatalf("POST /api/practice/prompt: %v", err)
	}
	defer pResp.Body.Close()
	if pResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", pResp.StatusCode)
	}
	var promptData struct {
		Topics []string               `json:"topics"`
		Briefs []models.PracticeBrief `json:"briefs"`
	}
	if err := json.NewDecoder(pResp.Body).Decode(&promptData); err != nil {
		t.Fatalf("decode prompt response: %v", err)
	}
	if len(promptData.Briefs) != 1 || promptData.Briefs[0].PersonaName != "Meera Shah" {
		t.Fatalf("expected structured brief, got %+v", promptData)
	}

	// 3. Create session with empty topic/brief auto-selects from bank and seeds opening_line
	autoBody, _ := json.Marshal(map[string]any{
		"module_id":     "critical_thinking",
		"activity_type": "root_cause_case",
		"mode":          "text",
	})
	autoResp, err := http.Post(httpSrv.URL+"/api/practice/sessions", "application/json", bytes.NewReader(autoBody))
	if err != nil {
		t.Fatalf("POST /api/practice/sessions (auto): %v", err)
	}
	defer autoResp.Body.Close()
	var autoCreated struct {
		Session models.PracticeSession `json:"session"`
	}
	if err := json.NewDecoder(autoResp.Body).Decode(&autoCreated); err != nil {
		t.Fatalf("decode auto session: %v", err)
	}
	if autoCreated.Session.Topic == "" || autoCreated.Session.Brief == nil || len(autoCreated.Session.Turns) == 0 {
		t.Fatalf("expected auto-picked brief and seeded opening turn, got %+v", autoCreated.Session)
	}

	// 4. Create session with explicit brief seeds opening_line immediately without LLM call
	createBody, _ := json.Marshal(map[string]any{
		"module_id":     "teamwork",
		"activity_type": "cross_team_collab",
		"mode":          "text",
		"brief":         promptData.Briefs[0],
	})
	cResp, err := http.Post(httpSrv.URL+"/api/practice/sessions", "application/json", bytes.NewReader(createBody))
	if err != nil {
		t.Fatalf("POST /api/practice/sessions: %v", err)
	}
	defer cResp.Body.Close()
	var created struct {
		Session models.PracticeSession `json:"session"`
	}
	if err := json.NewDecoder(cResp.Body).Decode(&created); err != nil {
		t.Fatalf("decode created session: %v", err)
	}
	if len(created.Session.Turns) != 1 || !strings.Contains(created.Session.Turns[0].Label, "Meera Shah") {
		t.Fatalf("expected seeded opening turn with persona label, got %+v", created.Session.Turns)
	}

	// 5. Turn persists conversation_id
	tResp, err := http.Post(httpSrv.URL+"/api/practice/sessions/"+created.Session.ID+"/turn", "application/json", bytes.NewBufferString(`{"message":"Let's add a lightweight compatibility adapter for 2 weeks."}`))
	if err != nil {
		t.Fatalf("POST turn: %v", err)
	}
	tResp.Body.Close()

	updated, err := srv.repo.GetPracticeSession(created.Session.ID)
	if err != nil {
		t.Fatalf("GetPracticeSession: %v", err)
	}
	if updated.ConversationID != "conv-practice-warm-42" {
		t.Fatalf("expected persisted ConversationID conv-practice-warm-42, got %q", updated.ConversationID)
	}
}

func TestPracticeAudioTurnUploadServeAndDelete(t *testing.T) {
	srv, dir := newTestServer(t)
	fakeAgy := filepath.Join(dir, "fake-agy")
	script := `#!/bin/sh
if echo "$*" | grep -q -- "--help"; then
  printf "Usage: agy --output-format stream-json\n"
  exit 0
fi
cat <<'EOF'
{"event":"init","conversation_id":"conv-audio-1"}
{"event":"result","result":{"conversation_id":"conv-audio-1","status":"SUCCESS","response":"` + "\x60\x60\x60" + `json\n{\"transcript\":\"Um clear writing scales engineering velocity.\",\"delivery_notes\":\"Calm pace with one filler.\",\"reply\":\"Strong opening! [ASK_QUESTIONS] How do you keep docs from drifting?\",\"ask_questions\":true,\"questions\":[\"How do you keep docs from drifting?\"],\"completed\":false}\n` + "\x60\x60\x60" + `"}}
EOF
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}
	t.Setenv("AGY_BIN", fakeAgy)
	t.Setenv("PLACEMENT_AGENT_MODE", "cold")

	httpSrv := httptest.NewServer(srv.Handler())
	defer httpSrv.Close()

	// 1a. Communication voice session defaults to live voice when PTY + agy are available
	liveCommResp, err := http.Post(httpSrv.URL+"/api/practice/sessions", "application/json", bytes.NewBufferString(`{
		"module_id":"communication",
		"activity_type":"voice_conversation",
		"mode":"voice"
	}`))
	if err != nil {
		t.Fatalf("POST live communication voice session: %v", err)
	}
	defer liveCommResp.Body.Close()
	if liveCommResp.StatusCode != http.StatusCreated {
		rawErr, _ := io.ReadAll(liveCommResp.Body)
		t.Fatalf("expected 201 for live communication session, got %d: %s", liveCommResp.StatusCode, string(rawErr))
	}
	var liveCommCreated struct {
		Session        models.PracticeSession `json:"session"`
		VoiceSessionID string                 `json:"voice_session_id"`
	}
	if err := json.NewDecoder(liveCommResp.Body).Decode(&liveCommCreated); err != nil {
		t.Fatalf("decode live comm session: %v", err)
	}
	if liveCommCreated.VoiceSessionID == "" || liveCommCreated.Session.VoiceSessionID == "" || len(liveCommCreated.Session.Turns) != 0 {
		t.Fatalf("expected live voice_session_id and empty initial turns for communication, got %+v (voice_session_id=%q)", liveCommCreated.Session, liveCommCreated.VoiceSessionID)
	}

	stopResp, err := http.Post(httpSrv.URL+"/api/practice/sessions/"+liveCommCreated.Session.ID+"/stop", "application/json", nil)
	if err != nil {
		t.Fatalf("POST stop live communication session: %v", err)
	}
	stopResp.Body.Close()

	// 1b. Communication recorded fallback (prefer_recorded) seeds opening_line without PTY
	commResp, err := http.Post(httpSrv.URL+"/api/practice/sessions", "application/json", bytes.NewBufferString(`{
		"module_id":"communication",
		"activity_type":"voice_conversation",
		"mode":"voice",
		"prefer_recorded":true
	}`))
	if err != nil {
		t.Fatalf("POST communication recorded fallback session: %v", err)
	}
	defer commResp.Body.Close()
	if commResp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for communication recorded fallback session, got %d", commResp.StatusCode)
	}
	var commCreated struct {
		Session models.PracticeSession `json:"session"`
	}
	if err := json.NewDecoder(commResp.Body).Decode(&commCreated); err != nil {
		t.Fatalf("decode comm session: %v", err)
	}
	if len(commCreated.Session.Turns) == 0 || commCreated.Session.VoiceSessionID != "" {
		t.Fatalf("expected seeded opening turn and no PTY voice_session_id, got %+v", commCreated.Session)
	}

	// 2. Public speaking voice session creates cleanly without PTY and without chat-seeded turns
	psResp, err := http.Post(httpSrv.URL+"/api/practice/sessions", "application/json", bytes.NewBufferString(`{
		"module_id":"public_speaking",
		"activity_type":"impromptu_speech",
		"mode":"voice"
	}`))
	if err != nil {
		t.Fatalf("POST public_speaking session: %v", err)
	}
	defer psResp.Body.Close()
	var psCreated struct {
		Session models.PracticeSession `json:"session"`
	}
	if err := json.NewDecoder(psResp.Body).Decode(&psCreated); err != nil {
		t.Fatalf("decode ps session: %v", err)
	}
	if len(psCreated.Session.Turns) != 0 {
		t.Fatalf("expected empty initial turns for public_speaking, got %+v", psCreated.Session.Turns)
	}

	// 3. Upload recorded WAV audio turn
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, err := mw.CreateFormFile("audio", "speech.wav")
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	wavStub := []byte("RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80\x3e\x00\x00\x00\x7d\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00")
	_, _ = fw.Write(wavStub)
	_ = mw.WriteField("duration_seconds", "120")
	_ = mw.WriteField("prep_notes", "Hook -> 3 points")
	_ = mw.Close()

	audioReq, _ := http.NewRequest(http.MethodPost, httpSrv.URL+"/api/practice/sessions/"+psCreated.Session.ID+"/audio-turn", &body)
	audioReq.Header.Set("Content-Type", mw.FormDataContentType())
	audioResp, err := http.DefaultClient.Do(audioReq)
	if err != nil {
		t.Fatalf("POST audio-turn: %v", err)
	}
	defer audioResp.Body.Close()
	if audioResp.StatusCode != http.StatusOK {
		rawErr, _ := io.ReadAll(audioResp.Body)
		t.Fatalf("expected 200 from audio-turn, got %d: %s", audioResp.StatusCode, string(rawErr))
	}
	var turnData struct {
		Session       models.PracticeSession `json:"session"`
		CandidateTurn models.PracticeTurn    `json:"candidate_turn"`
		AskQuestions  bool                   `json:"ask_questions"`
		Questions     []string               `json:"questions"`
	}
	if err := json.NewDecoder(audioResp.Body).Decode(&turnData); err != nil {
		t.Fatalf("decode audio-turn response: %v", err)
	}
	if !turnData.AskQuestions || len(turnData.Questions) != 1 {
		t.Fatalf("expected ask_questions=true with 1 question, got %+v", turnData)
	}
	if turnData.CandidateTurn.AudioURL == "" || turnData.Session.Metrics == nil || turnData.Session.Metrics.FillerCount < 1 {
		t.Fatalf("expected audio_url and filler metrics, got turn=%+v metrics=%+v", turnData.CandidateTurn, turnData.Session.Metrics)
	}

	// 4. Verify audio file is served over HTTP
	getAudio, err := http.Get(httpSrv.URL + turnData.CandidateTurn.AudioURL)
	if err != nil {
		t.Fatalf("GET audio file: %v", err)
	}
	servedBytes, _ := io.ReadAll(getAudio.Body)
	getAudio.Body.Close()
	if getAudio.StatusCode != http.StatusOK || !bytes.Equal(servedBytes, wavStub) {
		t.Fatalf("unexpected audio GET response: status=%d len=%d", getAudio.StatusCode, len(servedBytes))
	}

	// 5. Deleting session removes its audio directory
	delReq, _ := http.NewRequest(http.MethodDelete, httpSrv.URL+"/api/practice/sessions/"+psCreated.Session.ID, nil)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil {
		t.Fatalf("DELETE session: %v", err)
	}
	delResp.Body.Close()
	audioDir := filepath.Join(dir, "data", "uploads", "practice_audio", psCreated.Session.ID)
	if _, statErr := os.Stat(audioDir); !os.IsNotExist(statErr) {
		t.Fatalf("expected audio directory %s to be deleted, statErr=%v", audioDir, statErr)
	}
}
