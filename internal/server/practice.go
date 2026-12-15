package server

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"placement-tracker/internal/agent"
	"placement-tracker/internal/interview"
	"placement-tracker/internal/models"
	"placement-tracker/internal/practice"
	"placement-tracker/internal/telemetry"
)

type practiceCreateRequest struct {
	ModuleID      models.PracticeModuleID `json:"module_id"`
	ActivityType  string                  `json:"activity_type"`
	Mode          string                  `json:"mode"`
	PlacementID   int64                   `json:"placement_id"`
	Topic         string                  `json:"topic"`
	Brief         *models.PracticeBrief   `json:"brief,omitempty"`
	PromptContext string                  `json:"prompt_context"`
	Difficulty    string                  `json:"difficulty"`
	Tone          string                  `json:"tone"`
}

type practiceTurnRequest struct {
	Message string `json:"message"`
	Start   bool   `json:"start"`
}

type practiceEvaluateRequest struct {
	SubmissionText  string `json:"submission_text"`
	Tone            string `json:"tone"`
	DurationSeconds int    `json:"duration_seconds"`
	ChecklistNotes  string `json:"checklist_notes"`
}

type practicePromptRequest struct {
	ModuleID      models.PracticeModuleID `json:"module_id"`
	ActivityType  string                  `json:"activity_type"`
	Difficulty    string                  `json:"difficulty"`
	PlacementID   int64                   `json:"placement_id"`
	PromptContext string                  `json:"prompt_context"`
	Count         int                     `json:"count"`
	ExcludeTopics []string                `json:"exclude_topics"`
}

func newPracticeSessionID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("pr-%d", time.Now().UnixNano())
	}
	return "pr-" + hex.EncodeToString(buf)
}

func (s *Server) handlePracticeModules(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	stats, err := s.repo.GetPracticeModuleStats()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	av := s.interviewMgr.CheckAvailability(r.Context(), false)
	writeJSON(w, http.StatusOK, map[string]any{
		"modules":      practice.Catalog(),
		"stats":        stats,
		"voice_status": av,
	})
}

func (s *Server) handlePracticePrompt(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var req practicePromptRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024)).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}

	mod, ok := practice.LookupModule(req.ModuleID)
	if !ok {
		http.Error(w, "unknown practice module_id", http.StatusBadRequest)
		return
	}
	act := practice.LookupActivity(mod, req.ActivityType)
	difficulty := strings.TrimSpace(req.Difficulty)
	if difficulty == "" {
		difficulty = "Standard"
	}

	var ctxBundle practice.ContextBundle
	if req.PlacementID > 0 {
		if p, err := s.repo.GetPlacement(req.PlacementID); err == nil {
			ctxBundle.DriveSummary = formatDriveSummary(p)
		}
	}
	ctxBundle.RecentTopics, _ = s.repo.ListRecentPracticeTopics(mod.ID, 30)

	count := req.Count
	if count <= 0 || count > 5 {
		count = 3
	}

	if strings.TrimSpace(req.PromptContext) != "" {
		ctxBundle.ProfileSummary = s.loadInterviewProfileSummary()
		_, resumeText, _ := s.resolveDefaultResume()
		ctxBundle.ResumeSummary = resumeText
	}

	briefs, err := s.selectOrGenerateBriefs(r.Context(), mod, act, difficulty, req.PromptContext, ctxBundle, req.ExcludeTopics, count)
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	topics := make([]string, 0, len(briefs))
	for _, br := range briefs {
		topics = append(topics, br.Title)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"topics": topics,
		"briefs": briefs,
	})
}

func (s *Server) selectOrGenerateBriefs(
	parentCtx context.Context,
	mod models.PracticeModuleMeta,
	act models.PracticeActivity,
	difficulty string,
	extraContext string,
	ctxBundle practice.ContextBundle,
	extraExclude []string,
	count int,
) ([]models.PracticeBrief, error) {
	mergedAvoid := make([]string, 0, len(ctxBundle.RecentTopics)+len(extraExclude))
	mergedAvoid = append(mergedAvoid, ctxBundle.RecentTopics...)
	mergedAvoid = append(mergedAvoid, extraExclude...)

	// When the user supplied a custom scenario brief, honor it dynamically if the agent runner is available,
	// falling back to the pre-generated bank if unavailable or failing.
	if strings.TrimSpace(extraContext) != "" && s.agentPool != nil {
		if briefs, err := s.generateFreshBriefs(parentCtx, mod, act, difficulty, extraContext, ctxBundle, extraExclude, count); err == nil && len(briefs) > 0 {
			return briefs, nil
		}
	}

	if picked := practice.PickRandomBriefs(mod.ID, act.ID, difficulty, ctxBundle.DriveSummary, mergedAvoid, count); len(picked) > 0 {
		return picked, nil
	}

	return s.generateFreshBriefs(parentCtx, mod, act, difficulty, extraContext, ctxBundle, extraExclude, count)
}

func (s *Server) generateFreshBriefs(
	parentCtx context.Context,
	mod models.PracticeModuleMeta,
	act models.PracticeActivity,
	difficulty string,
	extraContext string,
	ctxBundle practice.ContextBundle,
	extraExclude []string,
	count int,
) ([]models.PracticeBrief, error) {
	if s.agentPool == nil {
		return nil, errors.New("prompt generator unavailable: agent runner not initialized")
	}

	sys, prompt := practice.BuildBriefGeneratorRequest(mod, act, difficulty, extraContext, ctxBundle, extraExclude, count)
	ctx, cancel := context.WithTimeout(parentCtx, 45*time.Second)
	defer cancel()

	res, err := s.agentPool.RunTurn(ctx, agent.Options{
		SystemPreamble: sys,
		Prompt:         prompt,
		Cwd:            filepath.Dir(s.profilePath),
	}, func(agent.Event) {})
	if err != nil {
		return nil, fmt.Errorf("prompt generation failed: %w", err)
	}
	if res == nil || strings.TrimSpace(res.Response) == "" {
		return nil, errors.New("prompt generation returned empty output")
	}

	mergedAvoid := make([]string, 0, len(ctxBundle.RecentTopics)+len(extraExclude))
	mergedAvoid = append(mergedAvoid, ctxBundle.RecentTopics...)
	mergedAvoid = append(mergedAvoid, extraExclude...)
	briefs := practice.ParseGeneratedBriefs(res.Response, mergedAvoid, count)
	if len(briefs) == 0 {
		return nil, errors.New("could not extract scenario briefs from agent output")
	}
	return briefs, nil
}

func (s *Server) handlePracticeSessions(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		moduleID := strings.TrimSpace(r.URL.Query().Get("module_id"))
		var placementID *int64
		if raw := strings.TrimSpace(r.URL.Query().Get("placement_id")); raw != "" {
			if id, err := strconv.ParseInt(raw, 10, 64); err == nil && id > 0 {
				placementID = &id
			}
		}
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		items, err := s.repo.ListPracticeSessions(moduleID, placementID, limit)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, items)

	case http.MethodPost:
		s.createPracticeSession(w, r)

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) createPracticeSession(w http.ResponseWriter, r *http.Request) {
	var req practiceCreateRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}

	mod, ok := practice.LookupModule(req.ModuleID)
	if !ok {
		http.Error(w, "unknown practice module_id", http.StatusBadRequest)
		return
	}
	act := practice.LookupActivity(mod, req.ActivityType)

	mode := strings.TrimSpace(req.Mode)
	if mode == "" {
		mode = act.DefaultMode
	}
	if mode == "" {
		mode = mod.DefaultMode
	}
	modeAllowed := false
	for _, m := range act.Modes {
		if m == mode {
			modeAllowed = true
			break
		}
	}
	if !modeAllowed {
		for _, m := range mod.SupportedModes {
			if m == mode {
				modeAllowed = true
				break
			}
		}
	}
	if !modeAllowed {
		http.Error(w, fmt.Sprintf("mode %q is not supported for %s", mode, mod.Title), http.StatusBadRequest)
		return
	}

	topic := strings.TrimSpace(req.Topic)
	difficulty := strings.TrimSpace(req.Difficulty)
	if difficulty == "" {
		difficulty = "Standard"
	}

	var placementIDPtr *int64
	var ctxBundle practice.ContextBundle
	if req.PlacementID > 0 {
		p, err := s.repo.GetPlacement(req.PlacementID)
		if err != nil {
			http.Error(w, "selected placement drive not found", http.StatusBadRequest)
			return
		}
		pid := req.PlacementID
		placementIDPtr = &pid
		ctxBundle.DriveSummary = formatDriveSummary(p)
	}
	ctxBundle.ProfileSummary = s.loadInterviewProfileSummary()
	_, resumeText, _ := s.resolveDefaultResume()
	ctxBundle.ResumeSummary = resumeText
	ctxBundle.RecentTopics, _ = s.repo.ListRecentPracticeTopics(mod.ID, 30)

	brief := req.Brief
	if brief != nil && topic == "" {
		topic = strings.TrimSpace(brief.Title)
	}
	if topic == "" {
		selected, selErr := s.selectOrGenerateBriefs(r.Context(), mod, act, difficulty, req.PromptContext, ctxBundle, nil, 1)
		if selErr != nil || len(selected) == 0 {
			errDetail := "no scenario available"
			if selErr != nil {
				errDetail = selErr.Error()
			}
			http.Error(w, "could not select a fresh prompt automatically ("+errDetail+"); enter a custom topic or retry", http.StatusServiceUnavailable)
			return
		}
		b := selected[0]
		brief = &b
		topic = b.Title
	}

	initialTurns := []models.PracticeTurn{}
	if mode == "text" && brief != nil && strings.TrimSpace(brief.OpeningLine) != "" {
		initialTurns = splitPersonaTurnsWithBrief(mod.ID, brief.OpeningLine, 0, brief)
	}

	sess := &models.PracticeSession{
		ID:             newPracticeSessionID(),
		ModuleID:       mod.ID,
		ActivityType:   act.ID,
		Mode:           mode,
		PlacementID:    placementIDPtr,
		Topic:          topic,
		Brief:          brief,
		PromptContext:  strings.TrimSpace(req.PromptContext),
		Difficulty:     difficulty,
		Tone:           strings.TrimSpace(req.Tone),
		Status:         "active",
		Turns:          initialTurns,
		Subscores:      []models.PracticeSubscore{},
		FeedbackStatus: "pending",
	}

	if mode == "voice" {
		av := s.interviewMgr.CheckAvailability(r.Context(), false)
		if !av.PTYSupported {
			http.Error(w, av.Error, http.StatusNotImplemented)
			return
		}
		if !av.Available {
			http.Error(w, av.Error, http.StatusServiceUnavailable)
			return
		}

		voicePrompt := practice.BuildVoicePrompt(mod, act, sess, ctxBundle)
		practiceID := sess.ID
		moduleID := mod.ID
		briefCopy := brief

		onEnd := func(ivSess *interview.Session) {
			s.finalizeVoicePractice(practiceID, moduleID, briefCopy, ivSess)
		}

		voiceSess, err := s.interviewMgr.Start(r.Context(), interview.SetupContext{
			Company:              mod.Title,
			Role:                 act.Title,
			InterviewFocus:       topic,
			SystemPromptOverride: voicePrompt,
		}, nil, onEnd)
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
		sess.VoiceSessionID = voiceSess.ID()
	}

	if err := s.repo.CreatePracticeSession(sess); err != nil {
		if sess.VoiceSessionID != "" {
			if vs, gErr := s.interviewMgr.Get(sess.VoiceSessionID); gErr == nil {
				_ = vs.StopWithReason("setup_failed")
			}
		}
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	if s.telemetry != nil {
		s.telemetry.Track(telemetry.Event{
			Event:   telemetry.EventAgentRun,
			Feature: "soft_skills_" + string(mod.ID),
			Status:  "started",
		})
	}

	created, err := s.repo.GetPracticeSession(sess.ID)
	if err != nil {
		created = sess
	}

	resp := map[string]any{
		"session": created,
	}
	if sess.VoiceSessionID != "" {
		resp["voice_session_id"] = sess.VoiceSessionID
	}
	writeJSON(w, http.StatusCreated, resp)
}

func (s *Server) finalizeVoicePractice(practiceID string, moduleID models.PracticeModuleID, brief *models.PracticeBrief, ivSess *interview.Session) {
	if ivSess == nil {
		return
	}
	endedAt := ivSess.EndedAt()
	if endedAt.IsZero() {
		endedAt = time.Now().UTC()
	}
	durationSec := int(endedAt.Sub(ivSess.StartedAt()).Seconds())
	if durationSec < 0 {
		durationSec = 0
	}

	rawTurns, _ := ivSess.TranscriptSnapshot()
	practiceTurns := convertVoiceTurnsToPracticeWithBrief(moduleID, rawTurns, brief)
	metrics := practice.ComputeTranscriptMetrics(practiceTurns)

	status := "completed"
	if ivSess.State() == interview.StateError || ivSess.State() == interview.StateAuthRequired {
		status = "error"
	}

	_ = s.repo.UpdatePracticeSessionTurns(practiceID, status, durationSec, practiceTurns, metrics)

	if ivSess.EndReason() == "server_shutdown" {
		return
	}
	go s.evaluatePracticeSession(practiceID)
}

var gdTagPrefix = regexp.MustCompile(`^\[(Moderator|Ananya|Rohan)\]\s*`)

func convertVoiceTurnsToPractice(moduleID models.PracticeModuleID, ivTurns []models.InterviewTurn) []models.PracticeTurn {
	return convertVoiceTurnsToPracticeWithBrief(moduleID, ivTurns, nil)
}

func convertVoiceTurnsToPracticeWithBrief(moduleID models.PracticeModuleID, ivTurns []models.InterviewTurn, brief *models.PracticeBrief) []models.PracticeTurn {
	out := make([]models.PracticeTurn, 0, len(ivTurns))
	for _, t := range ivTurns {
		if t.Speaker == "system" {
			out = append(out, models.PracticeTurn{
				Seq:       t.Seq,
				Speaker:   "system",
				Text:      t.Text,
				Timestamp: t.Timestamp,
			})
			continue
		}
		if t.Speaker == "candidate" {
			out = append(out, models.PracticeTurn{
				Seq:       t.Seq,
				Speaker:   "candidate",
				Label:     "You",
				Text:      t.Text,
				Timestamp: t.Timestamp,
			})
			continue
		}

		if moduleID == models.ModuleGroupDiscussion {
			split := splitPersonaTurnsWithBrief(moduleID, t.Text, len(out), brief)
			for i := range split {
				if t.Timestamp > 0 {
					split[i].Timestamp = t.Timestamp + int64(i)
				}
			}
			out = append(out, split...)
			continue
		}

		speaker := "coach"
		label := "Coach"
		if moduleID == models.ModuleInterviewEtiquette {
			label = "HR Panel"
		} else if moduleID == models.ModuleCriticalThinking || moduleID == models.ModuleTeamwork || moduleID == models.ModuleLeadership {
			speaker = "stakeholder"
			label = personaLabelFromBrief(brief, "Partner")
		}

		out = append(out, models.PracticeTurn{
			Seq:       len(out) + 1,
			Speaker:   speaker,
			Label:     label,
			Text:      t.Text,
			Timestamp: t.Timestamp,
		})
	}
	return out
}

func personaLabelFromBrief(brief *models.PracticeBrief, fallback string) string {
	if brief != nil && strings.TrimSpace(brief.PersonaName) != "" {
		if strings.TrimSpace(brief.PersonaRole) != "" {
			return fmt.Sprintf("%s · %s", strings.TrimSpace(brief.PersonaName), strings.TrimSpace(brief.PersonaRole))
		}
		return strings.TrimSpace(brief.PersonaName)
	}
	return fallback
}

func (s *Server) handlePracticeSessionRoutes(w http.ResponseWriter, r *http.Request) {
	rel := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/practice/sessions/"), "/")
	if rel == "" {
		http.NotFound(w, r)
		return
	}
	parts := strings.Split(rel, "/")
	id := parts[0]

	if len(parts) == 1 {
		switch r.Method {
		case http.MethodGet:
			sess, err := s.repo.GetPracticeSession(id)
			if err != nil {
				http.NotFound(w, r)
				return
			}
			writeJSON(w, http.StatusOK, sess)
		case http.MethodDelete:
			if err := s.repo.DeletePracticeSession(id); err != nil {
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
		return
	}

	if len(parts) != 2 {
		http.NotFound(w, r)
		return
	}
	action := parts[1]
	switch action {
	case "turn":
		s.handlePracticeTurn(w, r, id)
	case "evaluate":
		s.handlePracticeEvaluate(w, r, id)
	case "stop":
		s.handlePracticeStop(w, r, id)
	default:
		http.NotFound(w, r)
	}
}

func (s *Server) handlePracticeTurn(w http.ResponseWriter, r *http.Request, id string) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	sess, err := s.repo.GetPracticeSession(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	mod, ok := practice.LookupModule(sess.ModuleID)
	if !ok {
		http.Error(w, "unknown module", http.StatusBadRequest)
		return
	}
	act := practice.LookupActivity(mod, sess.ActivityType)

	var req practiceTurnRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024)).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}

	userMsg := strings.TrimSpace(req.Message)
	if !req.Start && userMsg == "" {
		http.Error(w, "message is required", http.StatusBadRequest)
		return
	}

	if userMsg != "" {
		sess.Turns = append(sess.Turns, models.PracticeTurn{
			Seq:       len(sess.Turns) + 1,
			Speaker:   "candidate",
			Label:     "You",
			Text:      userMsg,
			Timestamp: time.Now().UnixMilli(),
		})
		metrics := practice.ComputeTranscriptMetrics(sess.Turns)
		_ = s.repo.UpdatePracticeSessionTurns(sess.ID, "active", sess.DurationSeconds, sess.Turns, metrics)
	}

	sse, err := newSSEWriter(w)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	var ctxBundle practice.ContextBundle
	if sess.PlacementID != nil && *sess.PlacementID > 0 {
		if p, pErr := s.repo.GetPlacement(*sess.PlacementID); pErr == nil {
			ctxBundle.DriveSummary = formatDriveSummary(p)
		}
	}
	ctxBundle.ProfileSummary = s.loadInterviewProfileSummary()
	_, resumeText, _ := s.resolveDefaultResume()
	ctxBundle.ResumeSummary = resumeText

	warmResume := strings.TrimSpace(sess.ConversationID) != ""
	preamble := ""
	if !warmResume {
		preamble = practice.BuildScenarioSystemPreamble(mod, act, sess, ctxBundle)
	}
	prompt := practice.BuildScenarioTurnPromptWithWarm(sess, userMsg, warmResume)

	res, runErr := s.agentPool.RunTurn(r.Context(), agent.Options{
		SystemPreamble: preamble,
		Prompt:         prompt,
		ConversationID: sess.ConversationID,
		Cwd:            filepath.Dir(s.profilePath),
	}, func(ev agent.Event) {
		if ev.Kind == "text" && ev.Text != "" {
			sse.Send("text", map[string]any{"text": ev.Text, "step_index": ev.StepIndex})
		}
	})

	if runErr != nil || res == nil {
		msg := "Could not run practice turn."
		if runErr != nil {
			msg = runErr.Error()
		}
		sse.Send("error", map[string]string{"message": msg})
		sse.Send("done", map[string]any{"status": "error", "error": msg})
		return
	}

	if res.ConversationID != "" && res.ConversationID != sess.ConversationID {
		sess.ConversationID = res.ConversationID
		_ = s.repo.UpdatePracticeConversationID(sess.ID, res.ConversationID)
	}

	rawResp := strings.TrimSpace(res.Response)
	completed := strings.Contains(rawResp, "[SESSION_COMPLETE]")
	cleanResp := strings.TrimSpace(strings.ReplaceAll(rawResp, "[SESSION_COMPLETE]", ""))

	newTurns := splitPersonaTurnsWithBrief(sess.ModuleID, cleanResp, len(sess.Turns), sess.Brief)
	sess.Turns = append(sess.Turns, newTurns...)
	metrics := practice.ComputeTranscriptMetrics(sess.Turns)
	nextStatus := "active"
	if completed {
		nextStatus = "completed"
	}
	_ = s.repo.UpdatePracticeSessionTurns(sess.ID, nextStatus, sess.DurationSeconds, sess.Turns, metrics)

	sse.Send("turns", map[string]any{"turns": newTurns, "completed": completed})
	updated, _ := s.repo.GetPracticeSession(sess.ID)
	sse.Send("done", map[string]any{"status": "ok", "completed": completed, "session": updated})
}

var gdLinePrefix = regexp.MustCompile(`(?m)^\[(Moderator|Ananya|Rohan)\]\s*`)

func splitPersonaTurns(moduleID models.PracticeModuleID, text string, seqStart int) []models.PracticeTurn {
	return splitPersonaTurnsWithBrief(moduleID, text, seqStart, nil)
}

func splitPersonaTurnsWithBrief(moduleID models.PracticeModuleID, text string, seqStart int, brief *models.PracticeBrief) []models.PracticeTurn {
	now := time.Now().UnixMilli()
	if moduleID != models.ModuleGroupDiscussion {
		return []models.PracticeTurn{{
			Seq:       seqStart + 1,
			Speaker:   "stakeholder",
			Label:     personaLabelFromBrief(brief, "Partner"),
			Text:      text,
			Timestamp: now,
		}}
	}

	locs := gdLinePrefix.FindAllStringSubmatchIndex(text, -1)
	if len(locs) == 0 {
		return []models.PracticeTurn{{
			Seq:       seqStart + 1,
			Speaker:   "moderator",
			Label:     "Moderator",
			Text:      text,
			Timestamp: now,
		}}
	}

	var out []models.PracticeTurn
	for i, loc := range locs {
		tag := text[loc[2]:loc[3]]
		end := len(text)
		if i+1 < len(locs) {
			end = locs[i+1][0]
		}
		body := strings.TrimSpace(text[loc[1]:end])
		if body == "" {
			continue
		}
		speaker := "moderator"
		switch tag {
		case "Ananya":
			speaker = "peer_1"
		case "Rohan":
			speaker = "peer_2"
		}
		out = append(out, models.PracticeTurn{
			Seq:       seqStart + len(out) + 1,
			Speaker:   speaker,
			Label:     tag,
			Text:      body,
			Timestamp: now + int64(len(out)),
		})
	}
	if len(out) == 0 {
		return []models.PracticeTurn{{
			Seq:       seqStart + 1,
			Speaker:   "moderator",
			Label:     "Moderator",
			Text:      text,
			Timestamp: now,
		}}
	}
	return out
}

func (s *Server) handlePracticeEvaluate(w http.ResponseWriter, r *http.Request, id string) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	sess, err := s.repo.GetPracticeSession(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	var req practiceEvaluateRequest
	if r.Body != nil {
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 512*1024)).Decode(&req)
	}
	if strings.TrimSpace(req.SubmissionText) != "" || strings.TrimSpace(req.Tone) != "" || req.DurationSeconds > 0 {
		_ = s.repo.UpdatePracticeSubmission(id, strings.TrimSpace(req.SubmissionText), strings.TrimSpace(req.Tone), req.DurationSeconds)
	}
	if notes := strings.TrimSpace(req.ChecklistNotes); notes != "" {
		mergedCtx := strings.TrimSpace(sess.PromptContext)
		if mergedCtx != "" {
			mergedCtx += "\n"
		}
		mergedCtx += "[Candidate Etiquette Checklist Self-Audit]\n" + notes
		_ = s.repo.UpdatePracticePromptContext(id, mergedCtx)
	}
	_ = s.repo.UpdatePracticeEvaluation(id, "completed", "generating", sess.OverallScore, sess.Subscores, sess.Verdict, sess.FeedbackMarkdown, sess.ImprovedDraft)

	s.evaluatePracticeSession(id)

	updated, err := s.repo.GetPracticeSession(id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handlePracticeStop(w http.ResponseWriter, r *http.Request, id string) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	sess, err := s.repo.GetPracticeSession(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if sess.VoiceSessionID != "" {
		if vs, gErr := s.interviewMgr.Get(sess.VoiceSessionID); gErr == nil {
			_ = vs.StopWithReason("user_stopped")
		}
	}
	updated, err := s.repo.GetPracticeSession(id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) evaluatePracticeSession(id string) {
	sess, err := s.repo.GetPracticeSession(id)
	if err != nil {
		return
	}
	mod, ok := practice.LookupModule(sess.ModuleID)
	if !ok {
		return
	}
	act := practice.LookupActivity(mod, sess.ActivityType)

	var metrics *models.TranscriptMetrics
	if sess.Mode != "writing" {
		metrics = practice.ComputeTranscriptMetrics(sess.Turns)
		_ = s.repo.UpdatePracticeSessionTurns(sess.ID, "completed", sess.DurationSeconds, sess.Turns, metrics)
	}

	if sess.Mode != "writing" && (metrics == nil || metrics.CandidateTurns == 0) {
		_ = s.repo.UpdatePracticeEvaluation(
			sess.ID,
			"completed",
			"ready",
			0,
			[]models.PracticeSubscore{},
			"Incomplete",
			"### Overall Assessment\nNo candidate responses were captured before the session ended.\n\n### Actionable Drills\n- Speak clearly after the prompt opens (or submit at least one written turn) and then conclude the session.",
			"",
		)
		return
	}
	if sess.Mode == "writing" && strings.TrimSpace(sess.SubmissionText) == "" {
		_ = s.repo.UpdatePracticeEvaluation(
			sess.ID,
			"completed",
			"failed",
			0,
			[]models.PracticeSubscore{},
			"Incomplete",
			"### Draft Missing\nWrite your draft before running evaluation.",
			"",
		)
		return
	}

	_ = s.repo.UpdatePracticeEvaluation(sess.ID, "completed", "generating", sess.OverallScore, sess.Subscores, sess.Verdict, sess.FeedbackMarkdown, sess.ImprovedDraft)

	evalPrompt := practice.BuildEvaluatorPrompt(mod, act, sess, metrics)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	res, runErr := s.agentPool.RunTurn(ctx, agent.Options{
		SystemPreamble: "You are a strict placement soft-skills evaluator. Return valid JSON followed by concise markdown. Never call tools.",
		Prompt:         evalPrompt,
		Cwd:            filepath.Dir(s.profilePath),
	}, func(agent.Event) {})

	if runErr != nil || res == nil || strings.TrimSpace(res.Response) == "" {
		errMsg := "Could not generate evaluation."
		if runErr != nil {
			errMsg = runErr.Error()
		}
		_ = s.repo.UpdatePracticeEvaluation(
			sess.ID,
			"completed",
			"failed",
			0,
			[]models.PracticeSubscore{},
			"Pending",
			fmt.Sprintf("### Evaluation Unavailable\n%s\n\nYou can retry evaluation anytime.", errMsg),
			"",
		)
		return
	}

	score, subscores, verdict, improvedDraft, md := practice.ParseEvaluationResponse(res.Response)
	_ = s.repo.UpdatePracticeEvaluation(sess.ID, "completed", "ready", score, subscores, verdict, md, improvedDraft)
}
