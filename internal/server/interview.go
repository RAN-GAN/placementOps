package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
	"placement-tracker/internal/agent"
	"placement-tracker/internal/interview"
	"placement-tracker/internal/models"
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
1. Evaluate ONLY based on the actual transcript and role context provided below. Do NOT invent answers the candidate never gave.
2. NEVER invoke any file, command, or web tools. Respond directly in a single turn.
3. If the candidate repeatedly answered "no", skipped questions, or refused to engage, score strictly (0-30), set verdict to "Incomplete" or "No Hire", and call out the disengagement clearly.
4. Output a brief JSON block at the top:
` + "```json\n" + `{"overall_score": 0, "verdict": "Strong Hire|Hire|Borderline|No Hire|Incomplete"}` + "\n```" + `
followed by concise, actionable markdown sections:
- ### Overall Assessment
- ### Strengths
- ### Gaps & Missed Opportunities
- ### Question-by-Question Notes
- ### Next Steps to Improve`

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
	InterviewFocus  string                `json:"interview_focus"`
	CustomCompany   string                `json:"custom_company"`
	CustomRole      string                `json:"custom_role"`
	PastedContext   string                `json:"pasted_context"`
	Attachments     []models.UploadedFile `json:"attachments"`
	AuthorizeFiles  bool                  `json:"authorize_files"`
	AuthorizedPaths []string              `json:"authorized_paths"`
}

type interviewWSClientMsg struct {
	Type string `json:"type"` // note, raw_input, resize, stop, trigger_voice
	Text string `json:"text,omitempty"`
	Data string `json:"data,omitempty"`
	Cols uint16 `json:"cols,omitempty"`
	Rows uint16 `json:"rows,omitempty"`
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

	av := s.interviewMgr.CheckAvailability(r.Context(), false)
	if !av.PTYSupported {
		http.Error(w, av.Error, http.StatusNotImplemented)
		return
	}
	if !av.Available {
		http.Error(w, av.Error, http.StatusServiceUnavailable)
		return
	}

	setup, staged, err := s.buildInterviewSetupContext(req)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	var placementIDPtr *int64
	if req.PlacementID > 0 {
		pid := req.PlacementID
		placementIDPtr = &pid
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
	fmt.Fprintf(&prompt, "Company: %s\nRole: %s\nFocus: %s\nDuration: %d seconds\nEnd Reason: %s\n\n",
		nonEmptyOr(rec.CompanyName, "General"),
		nonEmptyOr(rec.Role, "Software Role"),
		nonEmptyOr(rec.InterviewFocus, "Technical & Behavioral"),
		rec.DurationSeconds,
		nonEmptyOr(rec.EndReason, "completed"),
	)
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
		_ = s.repo.UpdateMockInterviewFeedback(
			interviewID,
			"failed",
			0,
			"Pending",
			fmt.Sprintf("### Feedback Unavailable\n%s\n\nYou can retry generating feedback anytime from this session view.", errMsg),
		)
		return
	}

	score, verdict, md := parseFeedbackResponse(res.Response)
	_ = s.repo.UpdateMockInterviewFeedback(interviewID, "ready", score, verdict, md)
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

func nonEmptyOr(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return strings.TrimSpace(v)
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

	session, err := s.interviewMgr.Get(sessionID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}

	switch action {
	case "ws":
		s.handleInterviewWS(w, r, session)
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
	case "stop":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		_ = session.StopWithReason("user_stopped")
		writeJSON(w, http.StatusOK, map[string]any{"status": "stopped", "state": session.State()})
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
		if _, err := s.repo.GetMockInterview(id); err != nil {
			http.NotFound(w, r)
			return
		}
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

func (s *Server) handleInterviewWS(w http.ResponseWriter, r *http.Request, session *interview.Session) {
	conn, err := interviewWSUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	replay, ch, unsub := session.Subscribe()
	defer unsub()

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
			_ = session.StopWithReason("disconnected")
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
				_ = session.StopWithReason("disconnected")
				return
			}
		case <-pingTicker.C:
			_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				_ = conn.Close()
				<-doneRead
				_ = session.StopWithReason("disconnected")
				return
			}
		case <-doneRead:
			_ = conn.Close()
			_ = session.StopWithReason("disconnected")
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
	var prof map[string]any
	if err := json.Unmarshal(data, &prof); err != nil {
		return ""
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
