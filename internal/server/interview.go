package server

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
	"placement-tracker/internal/agent"
	"placement-tracker/internal/interview"
	"placement-tracker/internal/memory"
	"placement-tracker/internal/models"
	"placement-tracker/internal/practice"
	"placement-tracker/internal/telemetry"
)

const (
	maxSetupUploadBytes = 64 * 1024
	maxSetupTotalBytes  = 192 * 1024
	maxReportContextLen = 24 * 1024
	maxResumeContextLen = 24 * 1024
)

const interviewFeedbackPreamble = `You are a strict, fair technical hiring panelist evaluating a completed mock placement interview transcript.

STRICT RULES:
1. Evaluate ONLY based on the actual transcript, workspace code/notes, and role context provided below. Do NOT invent answers the candidate never gave.
2. NEVER invoke any file, command, or web tools. Respond directly in a single turn.
3. Calibrate scores honestly (0-35: disengaged/empty/skipped; 36-55: surface-level or major gaps; 56-75: solid baseline with minor gaps; 76-90: strong, concrete, sound trade-offs; 91-100: exceptional).
4. If the candidate repeatedly answered "no", skipped questions, or refused to engage, score strictly (0-30), set verdict to "Incomplete" or "No Hire", and call out the disengagement clearly.
5. Output ONE fenced JSON block at the top matching this exact schema:
` + "```json\n" + `{"overall_score": 0, "verdict": "Strong Hire|Hire|Borderline|No Hire|Incomplete", "subscores": [{"criterion": "...", "score": 0, "note": "..."}]}` + "\n```" + `
   Score EVERY requested rubric criterion in subscores (0-100) and cite a concrete phrase or technical detail from the transcript in each note.
6. Follow with concise, actionable markdown sections:
- ### Overall Assessment
- ### Strengths
- ### Gaps & Missed Opportunities
- ### Question-by-Question Notes
- ### Next Steps to Improve`

type textInterviewSession struct {
	mu             sync.Mutex
	id             string
	systemPreamble string
	conversationID string
	startedAt      time.Time
	turns          []models.InterviewTurn
	pinnedFacts    []string
	ended          bool
}

func newTextInterviewID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("iv-%d", time.Now().UnixNano())
	}
	return "iv-" + hex.EncodeToString(buf)
}

type defaultResumeInfo struct {
	Exists      bool   `json:"exists"`
	SourceLabel string `json:"source_label,omitempty"`
	Name        string `json:"name,omitempty"`
	Path        string `json:"path,omitempty"`
	IsBinary    bool   `json:"is_binary,omitempty"`
}

type interviewSetupRequest struct {
	PlacementID     int64                 `json:"placement_id"`
	IncludeProfile  bool                  `json:"include_profile"`
	IncludeResume   *bool                 `json:"include_resume"`
	IncludeReport   bool                  `json:"include_report"`
	IncludeMemory   *bool                 `json:"include_memory"`
	InterviewFocus  string                `json:"interview_focus"`
	Mode            string                `json:"mode"` // voice | text
	CustomCompany   string                `json:"custom_company"`
	CustomRole      string                `json:"custom_role"`
	PastedContext   string                `json:"pasted_context"`
	Attachments     []models.UploadedFile `json:"attachments"`
	AuthorizeFiles  bool                  `json:"authorize_files"`
	AuthorizedPaths []string              `json:"authorized_paths"`
}

type interviewWSClientMsg struct {
	Type  string `json:"type"` // note, raw_input, resize, stop, trigger_voice, set_mute, toggle_mute
	Text  string `json:"text,omitempty"`
	Data  string `json:"data,omitempty"`
	Muted *bool  `json:"muted,omitempty"`
	Cols  uint16 `json:"cols,omitempty"`
	Rows  uint16 `json:"rows,omitempty"`
}

var interviewWSUpgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 16384,
	CheckOrigin:     isAllowedInterviewOrigin,
}

func isAllowedInterviewOrigin(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "localhost" ||
		host == "127.0.0.1" ||
		host == "::1" ||
		strings.HasSuffix(host, ".localhost")
}

func (s *Server) handleInterviewStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	refresh := r.URL.Query().Get("refresh") == "1" || r.URL.Query().Get("refresh") == "true"
	av := s.interviewMgr.CheckAvailability(r.Context(), refresh)
	defResume, _, _ := s.resolveDefaultResume()
	memStats, _ := s.repo.GetMemoryStats()

	writeJSON(w, http.StatusOK, map[string]any{
		"available":         av.Available,
		"pty_supported":     av.PTYSupported,
		"path":              av.Path,
		"version":           av.Version,
		"authenticated":     av.Authenticated,
		"auth_mode":         av.AuthMode,
		"auth_detail":       av.AuthDetail,
		"error":             av.Error,
		"active_session_id": av.ActiveSessionID,
		"active_state":      av.ActiveState,
		"default_resume":    defResume,
		"memory_stats":      memStats,
	})
}

func (s *Server) handleInterviewSessions(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req interviewSetupRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}

	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode != "text" && mode != "recorded" {
		mode = "voice"
	}

	setup, staged, err := s.buildInterviewSetupContext(req)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	setup.Mode = mode

	var placementIDPtr *int64
	if req.PlacementID > 0 {
		pid := req.PlacementID
		placementIDPtr = &pid
	}

	if mode == "text" || mode == "recorded" {
		if s.agentPool == nil {
			http.Error(w, "interview runner unavailable", http.StatusServiceUnavailable)
			return
		}
		id := newTextInterviewID()
		now := time.Now().UTC()
		ts := &textInterviewSession{
			id:             id,
			systemPreamble: interview.BuildInterviewPrompt(setup),
			startedAt:      now,
			turns:          []models.InterviewTurn{},
		}
		s.mu.Lock()
		if s.textInterviews == nil {
			s.textInterviews = map[string]*textInterviewSession{}
		}
		s.textInterviews[id] = ts
		s.mu.Unlock()

		_ = s.repo.CreateMockInterview(&models.MockInterview{
			ID:             id,
			PlacementID:    placementIDPtr,
			CompanyName:    setup.Company,
			Role:           setup.Role,
			InterviewFocus: setup.InterviewFocus,
			Mode:           mode,
			Status:         "active",
			StartedAt:      now,
			FeedbackStatus: "pending",
		})
		if s.telemetry != nil {
			hasAtt := len(req.Attachments) > 0 || len(req.AuthorizedPaths) > 0
			s.telemetry.Track(telemetry.Event{
				Event:          telemetry.EventAgentRun,
				Feature:        "mock_interview_" + mode,
				Status:         "started",
				HasAttachments: &hasAtt,
			})
		}
		writeJSON(w, http.StatusCreated, map[string]any{
			"session_id": id,
			"state":      "active",
			"mode":       mode,
		})
		return
	}

	av := s.interviewMgr.CheckAvailability(r.Context(), false)
	if !av.PTYSupported {
		http.Error(w, av.Error, http.StatusNotImplemented)
		return
	}
	if !av.Available {
		http.Error(w, av.Error, http.StatusServiceUnavailable)
		return
	}

	onEnd := func(sess *interview.Session) {
		s.finalizeMockInterview(sess)
	}

	session, err := s.interviewMgr.Start(r.Context(), setup, staged, onEnd)
	if err != nil {
		switch {
		case errors.Is(err, interview.ErrSessionActive):
			http.Error(w, err.Error(), http.StatusConflict)
		case errors.Is(err, interview.ErrPTYUnsupported):
			http.Error(w, err.Error(), http.StatusNotImplemented)
		default:
			http.Error(w, err.Error(), http.StatusInternalServerError)
		}
		return
	}

	_ = s.repo.CreateMockInterview(&models.MockInterview{
		ID:             session.ID(),
		PlacementID:    placementIDPtr,
		CompanyName:    setup.Company,
		Role:           setup.Role,
		InterviewFocus: setup.InterviewFocus,
		Mode:           "voice",
		Status:         string(session.State()),
		StartedAt:      session.StartedAt(),
		FeedbackStatus: "pending",
	})

	if s.telemetry != nil {
		hasAtt := len(req.Attachments) > 0 || len(req.AuthorizedPaths) > 0
		s.telemetry.Track(telemetry.Event{
			Event:          telemetry.EventAgentRun,
			Feature:        "mock_interview",
			Status:         "started",
			HasAttachments: &hasAtt,
		})
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"session_id": session.ID(),
		"state":      session.State(),
		"mode":       "voice",
	})
}

func (s *Server) finalizeMockInterview(sess *interview.Session) {
	if sess == nil {
		return
	}
	endedAt := sess.EndedAt()
	if endedAt.IsZero() {
		endedAt = time.Now().UTC()
	}
	durationSec := int(endedAt.Sub(sess.StartedAt()).Seconds())
	if durationSec < 0 {
		durationSec = 0
	}

	turns, rawLog := sess.TranscriptSnapshot()
	reason := sess.EndReason()
	dbStatus := "completed"
	if sess.State() == interview.StateError || sess.State() == interview.StateAuthRequired {
		dbStatus = "error"
	}

	_ = s.repo.UpdateMockInterviewSession(sess.ID(), dbStatus, reason, &endedAt, durationSec, turns, rawLog)

	if reason == "server_shutdown" {
		return
	}
	go s.generateInterviewFeedback(sess.ID())
	go func(id string) {
		_, _ = s.extractAndSaveMockInterviewMemories(context.Background(), id)
	}(sess.ID())
}

func (s *Server) generateInterviewFeedback(interviewID string) {
	rec, err := s.repo.GetMockInterview(interviewID)
	if err != nil {
		return
	}

	var convLines []string
	meaningfulCount := 0
	for _, t := range rec.Transcript {
		if t.Speaker == "system" {
			continue
		}
		meaningfulCount++
		label := "Interviewer"
		if t.Speaker == "candidate" {
			label = "Candidate"
		}
		convLines = append(convLines, fmt.Sprintf("%s: %s", label, t.Text))
	}

	if meaningfulCount == 0 && strings.TrimSpace(rec.RawLog) == "" {
		_ = s.repo.UpdateMockInterviewFeedback(
			interviewID,
			"ready",
			0,
			"Incomplete",
			"### Overall Assessment\nThe session ended before any interview questions or candidate responses were recorded.\n\n### Next Steps to Improve\n- Ensure `agy login` is signed in and wait for the **Interview Started** indicator before speaking.",
		)
		return
	}

	_ = s.repo.UpdateMockInterviewFeedback(interviewID, "generating", rec.OverallScore, rec.Verdict, rec.FeedbackMarkdown)

	var prompt strings.Builder
	criteria := interview.FocusRubricCriteria(rec.InterviewFocus)
	fmt.Fprintf(&prompt, "Company: %s\nRole: %s\nFocus: %s\nMode: %s\nDuration: %d seconds\nEnd Reason: %s\nRubric Criteria (score each 0-100): %s\n\n",
		nonEmptyOr(rec.CompanyName, "General"),
		nonEmptyOr(rec.Role, "Software Role"),
		nonEmptyOr(rec.InterviewFocus, "Technical & Behavioral"),
		nonEmptyOr(rec.Mode, "voice"),
		rec.DurationSeconds,
		nonEmptyOr(rec.EndReason, "completed"),
		strings.Join(criteria, ", "),
	)
	if strings.TrimSpace(rec.WorkspaceText) != "" {
		prompt.WriteString("Candidate Code / Architecture Scratchpad:\n```\n")
		prompt.WriteString(truncateText(rec.WorkspaceText, 8000))
		prompt.WriteString("\n```\n\n")
	}
	if len(convLines) > 0 {
		prompt.WriteString("Transcript:\n")
		prompt.WriteString(strings.Join(convLines, "\n"))
	} else {
		prompt.WriteString("Raw Session Log:\n")
		prompt.WriteString(truncateText(rec.RawLog, 12000))
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	res, runErr := s.agentPool.RunTurn(ctx, agent.Options{
		SystemPreamble: interviewFeedbackPreamble,
		Prompt:         prompt.String(),
		Cwd:            filepath.Dir(s.profilePath),
	}, func(agent.Event) {})

	if runErr != nil || res == nil || strings.TrimSpace(res.Response) == "" {
		errMsg := "Could not generate automated feedback."
		if runErr != nil {
			errMsg = runErr.Error()
		}
		_ = s.repo.UpdateMockInterviewFeedbackWithSubscores(
			interviewID,
			"failed",
			0,
			nil,
			"Pending",
			fmt.Sprintf("### Feedback Unavailable\n%s\n\nYou can retry generating feedback anytime from this session view.", errMsg),
		)
		return
	}

	score, subscores, verdict, _, md := practice.ParseEvaluationResponse(res.Response)
	if strings.TrimSpace(verdict) == "" {
		verdict = "Completed"
	}
	_ = s.repo.UpdateMockInterviewFeedbackWithSubscores(interviewID, "ready", score, subscores, verdict, md)
}

func parseFeedbackResponse(raw string) (int, string, string) {
	score := 0
	verdict := "Completed"
	cleaned := strings.TrimSpace(raw)

	if jsonBlock := extractJSONObject(cleaned, func(obj map[string]any) bool {
		_, hasScore := obj["overall_score"]
		_, hasVerdict := obj["verdict"]
		return hasScore || hasVerdict
	}); jsonBlock != "" {
		var parsed struct {
			OverallScore int    `json:"overall_score"`
			Verdict      string `json:"verdict"`
		}
		if json.Unmarshal([]byte(jsonBlock), &parsed) == nil {
			if parsed.OverallScore >= 0 && parsed.OverallScore <= 100 {
				score = parsed.OverallScore
			}
			if strings.TrimSpace(parsed.Verdict) != "" {
				verdict = strings.TrimSpace(parsed.Verdict)
			}
		}
		// Remove leading fenced JSON block if present so UI displays clean markdown.
		if idx := strings.Index(cleaned, "```"); idx >= 0 && idx < 40 {
			if end := strings.Index(cleaned[idx+3:], "```"); end >= 0 {
				cleaned = strings.TrimSpace(cleaned[:idx] + cleaned[idx+3+end+3:])
			}
		}
	}

	return score, verdict, cleaned
}

func parseInterviewAudioTurnResponse(raw string) (transcript string, reply string, ended bool) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", "", false
	}
	if jsonBlock := extractJSONObject(cleaned, func(obj map[string]any) bool {
		_, hasT := obj["transcript"]
		_, hasR := obj["reply"]
		return hasT || hasR
	}); jsonBlock != "" {
		var parsed struct {
			Transcript string `json:"transcript"`
			Reply      string `json:"reply"`
			Ended      bool   `json:"ended"`
		}
		if json.Unmarshal([]byte(jsonBlock), &parsed) == nil {
			ended = parsed.Ended || strings.Contains(parsed.Reply, "[END_INTERVIEW]")
			reply = strings.TrimSpace(strings.ReplaceAll(parsed.Reply, "[END_INTERVIEW]", ""))
			return strings.TrimSpace(parsed.Transcript), reply, ended
		}
	}
	ended = strings.Contains(cleaned, "[END_INTERVIEW]")
	reply = strings.TrimSpace(strings.ReplaceAll(cleaned, "[END_INTERVIEW]", ""))
	return "", reply, ended
}

func nonEmptyOr(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return strings.TrimSpace(v)
}

func (s *Server) getTextInterview(id string) *textInterviewSession {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.textInterviews == nil {
		return nil
	}
	return s.textInterviews[id]
}

func (s *Server) handleInterviewSessionRoutes(w http.ResponseWriter, r *http.Request) {
	rel := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/interview/sessions/"), "/")
	parts := strings.Split(rel, "/")
	if len(parts) != 2 || strings.TrimSpace(parts[0]) == "" {
		http.NotFound(w, r)
		return
	}
	sessionID := parts[0]
	action := parts[1]

	if action == "memory" {
		s.handleInterviewSessionMemory(w, r, sessionID)
		return
	}

	if textSess := s.getTextInterview(sessionID); textSess != nil {
		s.handleTextInterviewAction(w, r, textSess, action)
		return
	}

	session, err := s.interviewMgr.Get(sessionID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}

	switch action {
	case "ws":
		s.handleInterviewWS(w, r, session)
	case "logs":
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		turns, rawLog, agyLog := session.LogsSnapshot()
		writeJSON(w, http.StatusOK, map[string]any{
			"session_id": session.ID(),
			"state":      session.State(),
			"turns":      turns,
			"raw_log":    rawLog,
			"agy_log":    agyLog,
		})
	case "note":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var body struct {
			Text string `json:"text"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&body); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		if err := session.SendNote(body.Text); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "sent"})
	case "workspace":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var body struct {
			Language string `json:"language"`
			Content  string `json:"content"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128*1024)).Decode(&body); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		_ = s.repo.UpdateMockInterviewWorkspace(session.ID(), body.Content)
		if err := session.SendWorkspaceSnapshot(body.Language, body.Content); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "sent"})
	case "stop":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		s.cancelInterviewDisconnect(session.ID())
		_ = session.StopWithReason("user_stopped")
		writeJSON(w, http.StatusOK, map[string]any{"status": "stopped", "state": session.State()})
	case "mute":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var body struct {
			Muted *bool `json:"muted"`
		}
		if r.Body != nil {
			if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4*1024)).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
				http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
				return
			}
		}
		var muteErr error
		var muted bool
		if body.Muted != nil {
			muteErr = session.SetMuted(*body.Muted)
			muted = session.Muted()
		} else {
			muted, muteErr = session.ToggleMute()
		}
		if muteErr != nil {
			http.Error(w, muteErr.Error(), http.StatusConflict)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"muted": muted})
	default:
		http.NotFound(w, r)
	}
}

func (s *Server) handleTextInterviewAction(w http.ResponseWriter, r *http.Request, ts *textInterviewSession, action string) {
	switch action {
	case "turn":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var req struct {
			Message       string `json:"message"`
			Start         bool   `json:"start"`
			WorkspaceText string `json:"workspace_text"`
			Language      string `json:"language"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		userMsg := strings.TrimSpace(req.Message)
		if !req.Start && userMsg == "" && strings.TrimSpace(req.WorkspaceText) == "" {
			http.Error(w, "message is required", http.StatusBadRequest)
			return
		}

		ts.mu.Lock()
		if ts.ended {
			ts.mu.Unlock()
			http.Error(w, "interview already ended", http.StatusConflict)
			return
		}
		convID := ts.conversationID
		preamble := ""
		if convID == "" {
			preamble = ts.systemPreamble
		}
		if userMsg != "" {
			ts.turns = append(ts.turns, models.InterviewTurn{
				Seq:       len(ts.turns) + 1,
				Speaker:   "candidate",
				Text:      userMsg,
				Timestamp: time.Now().UnixMilli(),
			})
		}
		var promptBuf strings.Builder
		if req.Start && len(ts.turns) == 0 {
			promptBuf.WriteString("Start the interview now. Greet briefly and present Question 1 / Problem 1.")
		} else {
			if convID == "" && len(ts.turns) > 1 {
				promptBuf.WriteString("Transcript so far:\n")
				for _, t := range ts.turns[:len(ts.turns)-1] {
					promptBuf.WriteString(t.Speaker + ": " + t.Text + "\n")
				}
				promptBuf.WriteString("\n")
			} else if convID != "" && (len(ts.turns) > 1 || len(ts.pinnedFacts) > 0) {
				prior := ts.turns
				if userMsg != "" && len(prior) > 0 {
					prior = prior[:len(prior)-1]
				}
				if recap := memory.BuildSessionTurnRecap(prior, ts.pinnedFacts, 2000); recap != "" {
					promptBuf.WriteString(recap)
					promptBuf.WriteString("\n\n")
				}
			}
			if userMsg != "" {
				promptBuf.WriteString("Candidate response:\n" + userMsg)
			}
			if strings.TrimSpace(req.WorkspaceText) != "" {
				lang := nonEmptyOr(req.Language, "code")
				fmt.Fprintf(&promptBuf, "\n\n[Candidate Code / Scratchpad (%s)]\n```\n%s\n```", lang, truncateText(req.WorkspaceText, 6000))
			}
		}
		turnsSnapshot := append([]models.InterviewTurn(nil), ts.turns...)
		ts.mu.Unlock()

		if strings.TrimSpace(req.WorkspaceText) != "" {
			_ = s.repo.UpdateMockInterviewWorkspace(ts.id, req.WorkspaceText)
		}
		_ = s.repo.UpdateMockInterviewSession(ts.id, "active", "", nil, int(time.Since(ts.startedAt).Seconds()), turnsSnapshot, "")

		sse, err := newSSEWriter(w)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Connection", "keep-alive")

		res, runErr := s.agentPool.RunTurn(r.Context(), agent.Options{
			SystemPreamble: preamble,
			Prompt:         promptBuf.String(),
			ConversationID: convID,
			Cwd:            filepath.Dir(s.profilePath),
		}, func(ev agent.Event) {
			if ev.Kind == "text" && ev.Text != "" {
				sse.Send("text", map[string]any{"text": ev.Text, "step_index": ev.StepIndex})
			}
		})
		if runErr != nil || res == nil {
			msg := "Interview turn failed."
			if runErr != nil {
				msg = runErr.Error()
			}
			sse.Send("error", map[string]string{"message": msg})
			sse.Send("done", map[string]any{"status": "error", "error": msg})
			return
		}

		rawResp := strings.TrimSpace(res.Response)
		ended := strings.Contains(rawResp, "[END_INTERVIEW]")
		endReason := "agent_ended"
		if !ended && interview.IsExplicitCandidateEndRequest(userMsg) {
			ended = true
			endReason = "user_stopped"
		}
		cleanResp := strings.TrimSpace(strings.ReplaceAll(rawResp, "[END_INTERVIEW]", ""))

		ts.mu.Lock()
		if res.ConversationID != "" {
			ts.conversationID = res.ConversationID
		}
		var newTurn *models.InterviewTurn
		if cleanResp != "" {
			t := models.InterviewTurn{
				Seq:       len(ts.turns) + 1,
				Speaker:   "interviewer",
				Text:      cleanResp,
				Timestamp: time.Now().UnixMilli(),
			}
			ts.turns = append(ts.turns, t)
			newTurn = &t
		}
		if ended {
			ts.ended = true
		}
		finalTurns := append([]models.InterviewTurn(nil), ts.turns...)
		ts.mu.Unlock()

		dur := int(time.Since(ts.startedAt).Seconds())
		if ended {
			now := time.Now().UTC()
			_ = s.repo.UpdateMockInterviewSession(ts.id, "completed", endReason, &now, dur, finalTurns, "")
			_ = s.repo.UpdateMockInterviewFeedbackWithSubscores(ts.id, "generating", 0, nil, "", "")
			go s.generateInterviewFeedback(ts.id)
			go func(id string) {
				_, _ = s.extractAndSaveMockInterviewMemories(context.Background(), id)
			}(ts.id)
		} else {
			_ = s.repo.UpdateMockInterviewSession(ts.id, "active", "", nil, dur, finalTurns, "")
		}

		sse.Send("turn", map[string]any{"turn": newTurn, "ended": ended})
		sse.Send("done", map[string]any{"status": "ok", "ended": ended})

	case "audio-turn":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if s.agentPool == nil {
			http.Error(w, "interview runner unavailable", http.StatusServiceUnavailable)
			return
		}

		ts.mu.Lock()
		if ts.ended {
			ts.mu.Unlock()
			http.Error(w, "interview already ended", http.StatusConflict)
			return
		}
		ts.mu.Unlock()

		r.Body = http.MaxBytesReader(w, r.Body, 25<<20)
		if err := r.ParseMultipartForm(10 << 20); err != nil {
			http.Error(w, "failed to parse audio upload: "+err.Error(), http.StatusBadRequest)
			return
		}
		defer r.MultipartForm.RemoveAll()

		fhList := r.MultipartForm.File["audio"]
		if len(fhList) == 0 {
			http.Error(w, "audio file is required", http.StatusBadRequest)
			return
		}
		fh := fhList[0]
		ext := strings.ToLower(filepath.Ext(fh.Filename))
		if ext == "" {
			ext = ".wav"
		}
		if !allowedPracticeAudioExts[ext] {
			http.Error(w, fmt.Sprintf("unsupported audio format: %s", ext), http.StatusBadRequest)
			return
		}

		durationSec, _ := strconv.Atoi(strings.TrimSpace(r.FormValue("duration_seconds")))
		if durationSec < 0 {
			durationSec = 0
		}
		workspaceText := strings.TrimSpace(r.FormValue("workspace_text"))
		language := strings.TrimSpace(r.FormValue("language"))

		tmpDir, err := os.MkdirTemp("", "interview-audio-*")
		if err != nil {
			http.Error(w, "failed to prepare temporary audio directory: "+err.Error(), http.StatusInternalServerError)
			return
		}
		defer os.RemoveAll(tmpDir)

		filename := fmt.Sprintf("turn-%d%s", time.Now().UnixMilli(), ext)
		savedPath := filepath.Join(tmpDir, filename)

		srcFile, err := fh.Open()
		if err != nil {
			http.Error(w, "failed to read uploaded audio: "+err.Error(), http.StatusInternalServerError)
			return
		}
		dstFile, err := os.OpenFile(savedPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			srcFile.Close()
			http.Error(w, "failed to save audio file: "+err.Error(), http.StatusInternalServerError)
			return
		}
		written, copyErr := io.Copy(dstFile, srcFile)
		srcFile.Close()
		closeErr := dstFile.Close()
		if copyErr != nil || closeErr != nil || written == 0 {
			http.Error(w, "uploaded audio is empty or unreadable", http.StatusBadRequest)
			return
		}

		if transcodedPath, ok := maybeTranscodeToWav(r.Context(), savedPath); ok {
			savedPath = transcodedPath
			filename = filepath.Base(transcodedPath)
			ext = ".wav"
			if info, statErr := os.Stat(savedPath); statErr == nil {
				written = info.Size()
			}
		}

		ts.mu.Lock()
		if ts.ended {
			ts.mu.Unlock()
			http.Error(w, "interview already ended", http.StatusConflict)
			return
		}
		convID := ts.conversationID
		preamble := ""
		if convID == "" {
			preamble = ts.systemPreamble
		}
		var promptBuf strings.Builder
		if convID == "" && len(ts.turns) > 0 {
			promptBuf.WriteString("Transcript so far:\n")
			for _, t := range ts.turns {
				promptBuf.WriteString(t.Speaker + ": " + t.Text + "\n")
			}
			promptBuf.WriteString("\n")
		} else if convID != "" && (len(ts.turns) > 0 || len(ts.pinnedFacts) > 0) {
			if recap := memory.BuildSessionTurnRecap(ts.turns, ts.pinnedFacts, 2000); recap != "" {
				promptBuf.WriteString(recap)
				promptBuf.WriteString("\n\n")
			}
		}
		if workspaceText != "" {
			lang := nonEmptyOr(language, "code")
			fmt.Fprintf(&promptBuf, "[Candidate Code / Scratchpad (%s)]\n```\n%s\n```\n\n", lang, truncateText(workspaceText, 6000))
		}
		if durationSec > 0 {
			fmt.Fprintf(&promptBuf, "Recorded candidate audio duration: %d seconds.\n", durationSec)
		}
		promptBuf.WriteString("Listen to the attached audio file using `read_file`.\n")
		promptBuf.WriteString("INSTRUCTIONS:\n")
		promptBuf.WriteString("1. Transcribe the candidate's spoken answer accurately into `transcript` (if completely silent or unintelligible, return \"\" for `transcript`).\n")
		promptBuf.WriteString("2. Write your concise interviewer response in `reply` (2-4 sentences ending in ONE focused question, or a 1-sentence polite closing if concluding—never narrate internal thoughts or answer your own question).\n")
		promptBuf.WriteString("3. Set `ended: true` ONLY if the interview should conclude now (after 3 consecutive refusals, explicit candidate request to end, or finishing the round).\n")
		promptBuf.WriteString("4. Return ONLY valid JSON matching: {\"transcript\": \"...\", \"reply\": \"...\", \"ended\": false}\n")
		ts.mu.Unlock()

		if workspaceText != "" {
			_ = s.repo.UpdateMockInterviewWorkspace(ts.id, workspaceText)
		}

		turnCtx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
		defer cancel()

		res, runErr := s.agentPool.RunTurn(turnCtx, agent.Options{
			SystemPreamble: preamble,
			Prompt:         promptBuf.String(),
			ConversationID: convID,
			Cwd:            filepath.Dir(s.profilePath),
			Attachments: []models.UploadedFile{{
				Name: filename,
				Path: savedPath,
				Type: mimeForAudioExt(ext),
				Size: written,
			}},
		}, func(agent.Event) {})
		if runErr != nil || res == nil || strings.TrimSpace(res.Response) == "" {
			msg := "Could not process recorded answer."
			if runErr != nil {
				msg = runErr.Error()
			}
			http.Error(w, msg, http.StatusServiceUnavailable)
			return
		}

		transcript, reply, ended := parseInterviewAudioTurnResponse(res.Response)
		if strings.TrimSpace(transcript) == "" {
			http.Error(w, "No speech detected in the recording. Please check your microphone and try again.", http.StatusUnprocessableEntity)
			return
		}
		endReason := "agent_ended"
		if !ended && interview.IsExplicitCandidateEndRequest(transcript) {
			ended = true
			endReason = "user_stopped"
		}

		nowMs := time.Now().UnixMilli()
		ts.mu.Lock()
		if res.ConversationID != "" {
			ts.conversationID = res.ConversationID
		}
		candTurn := models.InterviewTurn{
			Seq:       len(ts.turns) + 1,
			Speaker:   "candidate",
			Text:      transcript,
			Timestamp: nowMs,
		}
		ts.turns = append(ts.turns, candTurn)
		var intTurn *models.InterviewTurn
		if strings.TrimSpace(reply) != "" {
			it := models.InterviewTurn{
				Seq:       len(ts.turns) + 1,
				Speaker:   "interviewer",
				Text:      reply,
				Timestamp: nowMs + 1,
			}
			ts.turns = append(ts.turns, it)
			intTurn = &it
		}
		if ended {
			ts.ended = true
		}
		finalTurns := append([]models.InterviewTurn(nil), ts.turns...)
		ts.mu.Unlock()

		dur := int(time.Since(ts.startedAt).Seconds())
		if ended {
			now := time.Now().UTC()
			_ = s.repo.UpdateMockInterviewSession(ts.id, "completed", endReason, &now, dur, finalTurns, "")
			_ = s.repo.UpdateMockInterviewFeedbackWithSubscores(ts.id, "generating", 0, nil, "", "")
			go s.generateInterviewFeedback(ts.id)
			go func(id string) {
				_, _ = s.extractAndSaveMockInterviewMemories(context.Background(), id)
			}(ts.id)
		} else {
			_ = s.repo.UpdateMockInterviewSession(ts.id, "active", "", nil, dur, finalTurns, "")
		}

		writeJSON(w, http.StatusOK, map[string]any{
			"candidate_turn":   candTurn,
			"interviewer_turn": intTurn,
			"ended":            ended,
		})

	case "workspace":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var body struct {
			Language string `json:"language"`
			Content  string `json:"content"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128*1024)).Decode(&body); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		_ = s.repo.UpdateMockInterviewWorkspace(ts.id, body.Content)
		writeJSON(w, http.StatusOK, map[string]string{"status": "saved"})

	case "stop":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		ts.mu.Lock()
		alreadyEnded := ts.ended
		ts.ended = true
		finalTurns := append([]models.InterviewTurn(nil), ts.turns...)
		ts.mu.Unlock()
		if !alreadyEnded {
			now := time.Now().UTC()
			dur := int(time.Since(ts.startedAt).Seconds())
			_ = s.repo.UpdateMockInterviewSession(ts.id, "completed", "user_stopped", &now, dur, finalTurns, "")
			_ = s.repo.UpdateMockInterviewFeedbackWithSubscores(ts.id, "generating", 0, nil, "", "")
			go s.generateInterviewFeedback(ts.id)
			go func(id string) {
				_, _ = s.extractAndSaveMockInterviewMemories(context.Background(), id)
			}(ts.id)
		}
		writeJSON(w, http.StatusOK, map[string]any{"status": "stopped", "state": "stopped"})

	default:
		http.NotFound(w, r)
	}
}

func (s *Server) handleInterviewHistory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var placementID *int64
	if raw := strings.TrimSpace(r.URL.Query().Get("placement_id")); raw != "" {
		if id, err := strconv.ParseInt(raw, 10, 64); err == nil && id > 0 {
			placementID = &id
		}
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	items, err := s.repo.ListMockInterviews(placementID, limit)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleInterviewHistoryByID(w http.ResponseWriter, r *http.Request) {
	rel := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/interview/history/"), "/")
	if rel == "" {
		http.NotFound(w, r)
		return
	}
	parts := strings.Split(rel, "/")
	id := parts[0]

	if len(parts) == 2 && parts[1] == "feedback" && r.Method == http.MethodPost {
		rec, err := s.repo.GetMockInterview(id)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		_ = s.repo.UpdateMockInterviewFeedbackWithSubscores(id, "generating", rec.OverallScore, rec.Subscores, rec.Verdict, rec.FeedbackMarkdown)
		go s.generateInterviewFeedback(id)
		writeJSON(w, http.StatusAccepted, map[string]string{"status": "generating"})
		return
	}

	if len(parts) != 1 {
		http.NotFound(w, r)
		return
	}

	switch r.Method {
	case http.MethodGet:
		item, err := s.repo.GetMockInterview(id)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		writeJSON(w, http.StatusOK, item)
	case http.MethodDelete:
		if err := s.repo.DeleteMockInterview(id); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				http.NotFound(w, r)
				return
			}
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) cancelInterviewDisconnect(sessionID string) {
	s.mu.Lock()
	if s.disconnectTimers != nil {
		if t, ok := s.disconnectTimers[sessionID]; ok {
			t.Stop()
			delete(s.disconnectTimers, sessionID)
		}
	}
	s.mu.Unlock()
}

func (s *Server) scheduleInterviewDisconnect(session *interview.Session) {
	if session == nil || session.IsEnded() {
		return
	}
	id := session.ID()
	s.mu.Lock()
	if s.disconnectTimers == nil {
		s.disconnectTimers = map[string]*time.Timer{}
	}
	if old, ok := s.disconnectTimers[id]; ok {
		old.Stop()
	}
	grace := s.wsDisconnectGrace
	if grace <= 0 {
		grace = 20 * time.Second
	}
	s.disconnectTimers[id] = time.AfterFunc(grace, func() {
		s.mu.Lock()
		delete(s.disconnectTimers, id)
		s.mu.Unlock()
		if !session.IsEnded() {
			_ = session.StopWithReason("disconnected")
		}
	})
	s.mu.Unlock()
}

func (s *Server) handleInterviewWS(w http.ResponseWriter, r *http.Request, session *interview.Session) {
	conn, err := interviewWSUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	s.cancelInterviewDisconnect(session.ID())
	replay, ch, unsub := session.Subscribe()
	disconnectScheduled := false
	defer func() {
		unsub()
		if disconnectScheduled && !session.IsEnded() && session.SubscriberCount() == 0 {
			s.scheduleInterviewDisconnect(session)
		}
	}()

	conn.SetReadLimit(64 * 1024)
	_ = conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	})

	doneRead := make(chan struct{})
	go func() {
		defer close(doneRead)
		for {
			var msg interviewWSClientMsg
			if readErr := conn.ReadJSON(&msg); readErr != nil {
				return
			}
			_ = conn.SetReadDeadline(time.Now().Add(60 * time.Second))
			switch msg.Type {
			case "note":
				_ = session.SendNote(msg.Text)
			case "raw_input":
				_ = session.SendRaw(msg.Data)
			case "trigger_voice":
				_ = session.TriggerVoice()
			case "set_mute":
				if msg.Muted != nil {
					_ = session.SetMuted(*msg.Muted)
				}
			case "toggle_mute":
				_, _ = session.ToggleMute()
			case "resize":
				_ = session.Resize(msg.Cols, msg.Rows)
			case "stop":
				_ = session.StopWithReason("user_stopped")
				return
			}
		}
	}()

	writeEvent := func(ev interview.Event) error {
		_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		return conn.WriteJSON(ev)
	}

	for _, ev := range replay {
		if err := writeEvent(ev); err != nil {
			_ = conn.Close()
			<-doneRead
			disconnectScheduled = true
			return
		}
	}

	pingTicker := time.NewTicker(25 * time.Second)
	defer pingTicker.Stop()

	for {
		select {
		case ev, ok := <-ch:
			if !ok {
				_ = conn.SetWriteDeadline(time.Now().Add(2 * time.Second))
				_ = conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, "session ended"))
				_ = conn.Close()
				<-doneRead
				return
			}
			if err := writeEvent(ev); err != nil {
				_ = conn.Close()
				<-doneRead
				disconnectScheduled = true
				return
			}
		case <-pingTicker.C:
			_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				_ = conn.Close()
				<-doneRead
				disconnectScheduled = true
				return
			}
		case <-doneRead:
			_ = conn.Close()
			disconnectScheduled = true
			return
		}
	}
}

func (s *Server) resolveDefaultResume() (defaultResumeInfo, string, *interview.StagedFile) {
	// 1. Prefer Master Resume (or latest resume) from Resume Editor.
	if res, err := s.repo.GetMasterResume(); err == nil && res != nil {
		if src, readErr := s.readResumeSource(res); readErr == nil && strings.TrimSpace(src) != "" {
			return defaultResumeInfo{
				Exists:      true,
				SourceLabel: "Master Resume",
				Name:        res.Name,
				Path:        res.SourcePath,
			}, trimCap(compactResumeText(res.Name, src), maxResumeContextLen), nil
		}
	}
	if res, err := s.repo.GetLatestResume(); err == nil && res != nil {
		if src, readErr := s.readResumeSource(res); readErr == nil && strings.TrimSpace(src) != "" {
			return defaultResumeInfo{
				Exists:      true,
				SourceLabel: "Resume Editor",
				Name:        res.Name,
				Path:        res.SourcePath,
			}, trimCap(compactResumeText(res.Name, src), maxResumeContextLen), nil
		}
	}

	// 2. Check profile.json uploaded resume.
	if data, err := os.ReadFile(s.profilePath); err == nil {
		var prof map[string]any
		if json.Unmarshal(data, &prof) == nil {
			if resMap, ok := prof["resume"].(map[string]any); ok {
				relPath, _ := resMap["path"].(string)
				name, _ := resMap["name"].(string)
				if relPath != "" {
					if absPath, cleanRel, pathErr := s.resolveResumePath(relPath); pathErr == nil {
						if info, statErr := os.Stat(absPath); statErr == nil && !info.IsDir() {
							if name == "" {
								name = filepath.Base(cleanRel)
							}
							ext := strings.ToLower(filepath.Ext(name))
							if isPlainTextExt(ext) {
								if raw, readErr := os.ReadFile(absPath); readErr == nil && utf8.Valid(raw) {
									return defaultResumeInfo{
										Exists:      true,
										SourceLabel: "Profile Resume",
										Name:        name,
										Path:        cleanRel,
									}, trimCap(string(raw), maxResumeContextLen), nil
								}
							}
							if extracted := extractTextFromPath(absPath); extracted != "" {
								return defaultResumeInfo{
									Exists:      true,
									SourceLabel: "Profile Resume",
									Name:        name,
									Path:        cleanRel,
								}, trimCap(extracted, maxResumeContextLen), nil
							}
							return defaultResumeInfo{
								Exists:      true,
								SourceLabel: "Profile Resume",
								Name:        name,
								Path:        cleanRel,
								IsBinary:    true,
							}, fmt.Sprintf("Attached candidate resume file: %s (authorized for reading).", name), &interview.StagedFile{
								DisplayName: name,
								SourcePath:  absPath,
							}
						}
					}
				}
			}
		}
	}

	// 3. Fallback to workspace cv.md if present.
	if cv := strings.TrimSpace(s.readCVMarkdown()); cv != "" {
		return defaultResumeInfo{
			Exists:      true,
			SourceLabel: "Workspace CV",
			Name:        "cv.md",
			Path:        "cv.md",
		}, trimCap(cv, maxResumeContextLen), nil
	}

	return defaultResumeInfo{Exists: false}, "", nil
}

func trimCap(s string, max int) string {
	s = strings.TrimSpace(s)
	if len(s) > max {
		return s[:max] + "\n... [truncated]"
	}
	return s
}

func (s *Server) buildInterviewSetupContext(req interviewSetupRequest) (interview.SetupContext, []interview.StagedFile, error) {
	ctx := interview.SetupContext{
		Company:        strings.TrimSpace(req.CustomCompany),
		Role:           strings.TrimSpace(req.CustomRole),
		InterviewFocus: strings.TrimSpace(req.InterviewFocus),
		CustomContext:  strings.TrimSpace(req.PastedContext),
	}

	var staged []interview.StagedFile

	if req.PlacementID > 0 {
		p, err := s.repo.GetPlacement(req.PlacementID)
		if err != nil {
			return ctx, nil, fmt.Errorf("selected placement drive not found")
		}
		if ctx.Company == "" {
			ctx.Company = p.CompanyName
		}
		if ctx.Role == "" {
			ctx.Role = p.Role
		}
		ctx.DriveSummary = formatDriveSummary(p)
		if req.IncludeReport {
			if reportBytes := s.loadReportBytes(p); len(reportBytes) > 0 {
				reportText := trimCap(string(reportBytes), maxReportContextLen)
				ctx.DriveSummary += "\n\nPrep Report Notes:\n" + reportText
			}
		}
	}

	includeResume := true
	if req.IncludeResume != nil {
		includeResume = *req.IncludeResume
	}
	if includeResume {
		_, resumeText, resumeStage := s.resolveDefaultResume()
		if resumeText != "" {
			ctx.ResumeSummary = resumeText
		}
		if resumeStage != nil {
			staged = append(staged, *resumeStage)
		}
	}

	if req.IncludeProfile {
		if summary := s.loadInterviewProfileSummary(); summary != "" {
			ctx.ProfileSummary = summary
		}
	}

	includeMemory := true
	if req.IncludeMemory != nil {
		includeMemory = *req.IncludeMemory
	}
	if includeMemory {
		mems, block := s.loadLearnedMemoriesForPrompt(ctx.InterviewFocus, 5500)
		ctx.LearnedMemories = mems
		ctx.LearnedMemory = block
		ctx.LiveMemoryContent = memory.BuildLiveWorkingMemoryMarkdown(mems, nil, nil)
	}

	rootDir := filepath.Dir(s.profilePath)
	attachments, err := s.sanitizeAttachments(req.Attachments)
	if err != nil {
		return ctx, nil, err
	}

	totalInline := 0
	for _, a := range attachments {
		absPath := filepath.Join(rootDir, filepath.FromSlash(a.Path))
		ext := strings.ToLower(filepath.Ext(a.Name))
		if isPlainTextExt(ext) && totalInline < maxSetupTotalBytes {
			data, readErr := os.ReadFile(absPath)
			if readErr == nil && utf8.Valid(data) {
				content := trimCap(string(data), maxSetupUploadBytes)
				totalInline += len(content)
				ctx.UploadedTexts = append(ctx.UploadedTexts, interview.UploadedContext{
					Name:    a.Name,
					Content: content,
				})
				if !req.AuthorizeFiles {
					continue
				}
			}
		} else if totalInline < maxSetupTotalBytes {
			if extracted := extractTextFromPath(absPath); extracted != "" {
				content := trimCap(extracted, maxSetupUploadBytes)
				totalInline += len(content)
				ctx.UploadedTexts = append(ctx.UploadedTexts, interview.UploadedContext{
					Name:    a.Name,
					Content: content,
				})
				if !req.AuthorizeFiles {
					continue
				}
			}
		}
		if req.AuthorizeFiles || !isPlainTextExt(ext) {
			staged = append(staged, interview.StagedFile{
				DisplayName: a.Name,
				SourcePath:  absPath,
			})
		}
	}

	for _, rawPath := range req.AuthorizedPaths {
		p := strings.TrimSpace(rawPath)
		if p == "" {
			continue
		}
		absPath := p
		if !filepath.IsAbs(absPath) {
			absPath = filepath.Join(rootDir, filepath.FromSlash(p))
		}
		absPath = filepath.Clean(absPath)
		info, statErr := os.Stat(absPath)
		if statErr != nil {
			return ctx, nil, fmt.Errorf("authorized file path %q not found", rawPath)
		}
		if info.IsDir() {
			return ctx, nil, fmt.Errorf("authorized path %q must be a file, not a directory", rawPath)
		}
		staged = append(staged, interview.StagedFile{
			DisplayName: filepath.Base(absPath),
			SourcePath:  absPath,
		})
	}

	return ctx, staged, nil
}

func isPlainTextExt(ext string) bool {
	switch strings.ToLower(ext) {
	case ".txt", ".md", ".csv", ".json", ".typ", ".log", ".yaml", ".yml":
		return true
	default:
		return false
	}
}

func formatDriveSummary(p *models.Placement) string {
	var lines []string
	lines = append(lines, fmt.Sprintf("Company: %s", p.CompanyName))
	lines = append(lines, fmt.Sprintf("Role: %s", p.Role))
	if p.JobType != "" {
		lines = append(lines, fmt.Sprintf("Job Type: %s", p.JobType))
	}
	if p.Tier != "" {
		lines = append(lines, fmt.Sprintf("Tier: %s", p.Tier))
	}
	if p.CTC != "" {
		lines = append(lines, fmt.Sprintf("CTC: %s", p.CTC))
	}
	if p.Stipend != "" {
		lines = append(lines, fmt.Sprintf("Stipend: %s", p.Stipend))
	}
	if p.Location != "" {
		lines = append(lines, fmt.Sprintf("Location: %s", p.Location))
	}
	if len(p.SelectionRounds) > 0 {
		lines = append(lines, "Selection Rounds: "+strings.Join(p.SelectionRounds, " -> "))
	}
	if len(p.MatchingSkills) > 0 {
		lines = append(lines, "Candidate Matching Skills: "+strings.Join(p.MatchingSkills, ", "))
	}
	if len(p.MissingSkills) > 0 {
		lines = append(lines, "Skill Gaps to Probe: "+strings.Join(p.MissingSkills, ", "))
	}
	if len(p.PrepInsights) > 0 {
		lines = append(lines, "Prep Insights:\n- "+strings.Join(p.PrepInsights, "\n- "))
	}
	if strings.TrimSpace(p.Notes) != "" {
		lines = append(lines, "Drive Notes:\n"+strings.TrimSpace(p.Notes))
	}
	if strings.TrimSpace(p.RoundNotes) != "" {
		lines = append(lines, "Round Notes:\n"+strings.TrimSpace(p.RoundNotes))
	}
	if strings.TrimSpace(p.RawMessage) != "" {
		lines = append(lines, "Original Notice:\n"+trimCap(p.RawMessage, 4000))
	}
	return strings.Join(lines, "\n")
}

func (s *Server) loadInterviewProfileSummary() string {
	data, err := os.ReadFile(s.profilePath)
	if err != nil {
		return ""
	}
	var structured models.CandidateProfile
	if err := json.Unmarshal(data, &structured); err == nil {
		var lines []string
		if strings.TrimSpace(structured.Name) != "" {
			lines = append(lines, "- Name: "+strings.TrimSpace(structured.Name))
		}
		if strings.TrimSpace(structured.Education.Degree) != "" {
			lines = append(lines, "- Degree: "+strings.TrimSpace(structured.Education.Degree))
		}
		if strings.TrimSpace(structured.Education.Branch) != "" {
			lines = append(lines, "- Branch: "+strings.TrimSpace(structured.Education.Branch))
		}
		if structured.Education.GraduationYear > 0 {
			lines = append(lines, fmt.Sprintf("- Graduation Year: %d", structured.Education.GraduationYear))
		}
		if structured.Education.CGPA > 0 {
			lines = append(lines, fmt.Sprintf("- CGPA: %.2f", structured.Education.CGPA))
		}

		skillBuckets := []struct {
			label string
			vals  []string
		}{
			{"Languages", structured.Skills.Languages},
			{"Backend", structured.Skills.Backend},
			{"Frontend", structured.Skills.Frontend},
			{"Databases", structured.Skills.Databases},
			{"Tools & DevOps", structured.Skills.ToolsAndDevOps},
			{"Core CS", structured.Skills.CoreCS},
			{"Systems & Networking", structured.Skills.SystemsNetworking},
			{"AI / ML", structured.Skills.AI},
			{"Security", structured.Skills.Security},
		}
		var skillLines []string
		for _, sb := range skillBuckets {
			if len(sb.vals) > 0 {
				skillLines = append(skillLines, fmt.Sprintf("  - %s: %s", sb.label, strings.Join(sb.vals, ", ")))
			}
		}
		if len(skillLines) > 0 {
			lines = append(lines, "- Skills:\n"+strings.Join(skillLines, "\n"))
		}

		if len(structured.Projects) > 0 {
			lines = append(lines, "- Projects:")
			for _, pr := range structured.Projects {
				if strings.TrimSpace(pr.Title) == "" {
					continue
				}
				entry := "  - " + strings.TrimSpace(pr.Title)
				if len(pr.TechStack) > 0 {
					entry += " [" + strings.Join(pr.TechStack, ", ") + "]"
				}
				if strings.TrimSpace(pr.Description) != "" {
					entry += ": " + strings.TrimSpace(pr.Description)
				}
				lines = append(lines, entry)
			}
		}
		if len(structured.Experience) > 0 {
			lines = append(lines, "- Experience:")
			for _, ex := range structured.Experience {
				if strings.TrimSpace(ex.Role) == "" && strings.TrimSpace(ex.Company) == "" {
					continue
				}
				entry := fmt.Sprintf("  - %s at %s", strings.TrimSpace(ex.Role), strings.TrimSpace(ex.Company))
				if strings.TrimSpace(ex.Duration) != "" {
					entry += " (" + strings.TrimSpace(ex.Duration) + ")"
				}
				if strings.TrimSpace(ex.Description) != "" {
					entry += ": " + strings.TrimSpace(ex.Description)
				}
				lines = append(lines, entry)
			}
		}
		if len(lines) > 1 || (len(lines) == 1 && !strings.HasPrefix(lines[0], "- Name:")) {
			return trimCap(strings.Join(lines, "\n"), 8*1024)
		}
	}

	var prof map[string]any
	if err := json.Unmarshal(data, &prof); err != nil {
		return ""
	}
	var lines []string
	addStr := func(label string, keys ...string) {
		for _, k := range keys {
			if v, ok := prof[k].(string); ok && strings.TrimSpace(v) != "" {
				lines = append(lines, fmt.Sprintf("- %s: %s", label, strings.TrimSpace(v)))
				return
			}
		}
	}
	addStr("Name", "name", "full_name")
	addStr("Degree", "degree", "program")
	addStr("Branch", "branch", "department")
	if v, ok := prof["graduation_year"]; ok {
		lines = append(lines, fmt.Sprintf("- Graduation Year: %v", v))
	}
	if v, ok := prof["cgpa"]; ok {
		lines = append(lines, fmt.Sprintf("- CGPA: %v", v))
	}
	if skills, ok := prof["skills"].([]any); ok && len(skills) > 0 {
		var sList []string
		for _, sk := range skills {
			if st := strings.TrimSpace(fmt.Sprintf("%v", sk)); st != "" {
				sList = append(sList, st)
			}
		}
		if len(sList) > 0 {
			lines = append(lines, "- Skills: "+strings.Join(sList, ", "))
		}
	}
	if len(lines) > 0 {
		return trimCap(strings.Join(lines, "\n"), 8*1024)
	}
	delete(prof, "resume")
	encoded, err := json.Marshal(prof)
	if err != nil {
		return ""
	}
	return trimCap(string(encoded), 12*1024)
}

func compactResumeText(name, raw string) string {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasSuffix(strings.ToLower(name), ".typ") && !strings.Contains(trimmed, "#set page(") {
		return trimmed
	}
	// Strip Typst layout preamble/macros so the voice model receives dense, clean text.
	var out []string
	skipBlock := false
	parenDepth := 0
	for _, line := range strings.Split(trimmed, "\n") {
		t := strings.TrimSpace(line)
		if t == "" {
			continue
		}
		if skipBlock {
			parenDepth += strings.Count(t, "{") + strings.Count(t, "(")
			parenDepth -= strings.Count(t, "}") + strings.Count(t, ")")
			if parenDepth <= 0 {
				skipBlock = false
				parenDepth = 0
			}
			continue
		}
		if strings.HasPrefix(t, "#set ") || strings.HasPrefix(t, "#show ") || strings.HasPrefix(t, "#let ") ||
			strings.HasPrefix(t, "#import ") {
			parenDepth = strings.Count(t, "{") + strings.Count(t, "(") - strings.Count(t, "}") - strings.Count(t, ")")
			if parenDepth > 0 {
				skipBlock = true
			}
			continue
		}
		if strings.HasPrefix(t, "#section(") {
			t = strings.TrimPrefix(t, "#section(")
			t = strings.TrimSuffix(t, ")")
			t = strings.Trim(t, `" `)
			out = append(out, "\n## "+t)
			continue
		}
		if t == "[" || t == "]" || t == ")," || t == ")" || t == "#entry(" || t == "#project(" || strings.HasPrefix(t, "columns:") || strings.HasPrefix(t, "stroke:") || strings.HasPrefix(t, "inset:") || strings.HasPrefix(t, "align:") {
			continue
		}
		out = append(out, t)
	}
	if len(out) == 0 {
		return trimmed
	}
	return strings.TrimSpace(strings.Join(out, "\n"))
}
