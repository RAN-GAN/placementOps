package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"placement-tracker/internal/agent"
	"placement-tracker/internal/interview"
	"placement-tracker/internal/memory"
	"placement-tracker/internal/models"
)

type memoryUpsertRequest struct {
	ID         string                `json:"id"`
	Category   models.MemoryCategory `json:"category"`
	Subject    string                `json:"subject"`
	Summary    string                `json:"summary"`
	Details    models.MemoryDetails  `json:"details"`
	FollowUps  []string              `json:"follow_ups"`
	WeakSpots  []string              `json:"weak_spots"`
	SourceType string                `json:"source_type"`
	SourceID   string                `json:"source_id"`
	Pinned     *bool                 `json:"pinned"`
	Archived   *bool                 `json:"archived"`
}

type sessionMemoryPinRequest struct {
	Category    models.MemoryCategory `json:"category"`
	Subject     string                `json:"subject"`
	Text        string                `json:"text"`
	Details     models.MemoryDetails  `json:"details"`
	FollowUps   []string              `json:"follow_ups"`
	WeakSpots   []string              `json:"weak_spots"`
	Pinned      *bool                 `json:"pinned"`
	RemindAgent bool                  `json:"remind_agent"`
}

type memoryExtractRequest struct {
	SourceType string `json:"source_type"` // mock_interview | practice
	SourceID   string `json:"source_id"`
}

func (s *Server) handleMemories(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		category := strings.TrimSpace(r.URL.Query().Get("category"))
		query := strings.TrimSpace(r.URL.Query().Get("q"))
		pinnedOnly := r.URL.Query().Get("pinned") == "1" || r.URL.Query().Get("pinned") == "true"
		includeArchived := r.URL.Query().Get("include_archived") == "1" || r.URL.Query().Get("include_archived") == "true"
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))

		items, err := s.repo.ListMemories(category, query, pinnedOnly, includeArchived, limit)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		stats, _ := s.repo.GetMemoryStats()
		writeJSON(w, http.StatusOK, map[string]any{
			"memories": items,
			"stats":    stats,
		})

	case http.MethodPost:
		var req memoryUpsertRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		if strings.TrimSpace(req.Subject) == "" && strings.TrimSpace(req.Summary) == "" {
			http.Error(w, "subject or summary is required", http.StatusBadRequest)
			return
		}
		now := time.Now().UTC()
		m := &models.CandidateMemory{
			ID:              strings.TrimSpace(req.ID),
			Category:        req.Category,
			Subject:         strings.TrimSpace(req.Subject),
			Summary:         strings.TrimSpace(req.Summary),
			Details:         req.Details,
			FollowUps:       req.FollowUps,
			WeakSpots:       req.WeakSpots,
			SourceType:      nonEmptyOr(req.SourceType, "manual"),
			SourceID:        strings.TrimSpace(req.SourceID),
			Pinned:          req.Pinned != nil && *req.Pinned,
			Archived:        req.Archived != nil && *req.Archived,
			LastDiscussedAt: &now,
		}
		saved, merged, err := s.repo.UpsertMemoryBySubject(m)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		stats, _ := s.repo.GetMemoryStats()
		code := http.StatusCreated
		if merged {
			code = http.StatusOK
		}
		writeJSON(w, code, map[string]any{
			"memory": saved,
			"merged": merged,
			"stats":  stats,
		})

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleMemoryByID(w http.ResponseWriter, r *http.Request) {
	id := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/memory/"), "/")
	if id == "" || strings.Contains(id, "/") {
		http.NotFound(w, r)
		return
	}

	switch r.Method {
	case http.MethodGet:
		item, err := s.repo.GetMemory(id)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				http.NotFound(w, r)
				return
			}
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, item)

	case http.MethodPut:
		existing, err := s.repo.GetMemory(id)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				http.NotFound(w, r)
				return
			}
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		var req memoryUpsertRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		if strings.TrimSpace(string(req.Category)) != "" {
			existing.Category = req.Category
		}
		if strings.TrimSpace(req.Subject) != "" {
			existing.Subject = strings.TrimSpace(req.Subject)
		}
		if req.Summary != "" {
			existing.Summary = strings.TrimSpace(req.Summary)
		}
		existing.Details = req.Details
		if req.FollowUps != nil {
			existing.FollowUps = req.FollowUps
		}
		if req.WeakSpots != nil {
			existing.WeakSpots = req.WeakSpots
		}
		if req.Pinned != nil {
			existing.Pinned = *req.Pinned
		}
		if req.Archived != nil {
			existing.Archived = *req.Archived
		}
		if err := s.repo.UpdateMemory(existing); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		updated, err := s.repo.GetMemory(id)
		if err != nil {
			updated = existing
		}
		stats, _ := s.repo.GetMemoryStats()
		writeJSON(w, http.StatusOK, map[string]any{
			"memory": updated,
			"stats":  stats,
		})

	case http.MethodDelete:
		if err := s.repo.DeleteMemory(id); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				http.NotFound(w, r)
				return
			}
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		stats, _ := s.repo.GetMemoryStats()
		writeJSON(w, http.StatusOK, map[string]any{"status": "deleted", "stats": stats})

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleMemoryExtract(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if s.agentPool == nil {
		http.Error(w, "memory extractor unavailable: agent runner not initialized", http.StatusServiceUnavailable)
		return
	}
	var req memoryExtractRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}
	sourceType := strings.ToLower(strings.TrimSpace(req.SourceType))
	sourceID := strings.TrimSpace(req.SourceID)
	if sourceID == "" {
		http.Error(w, "source_id is required", http.StatusBadRequest)
		return
	}

	var saved []models.CandidateMemory
	var err error
	switch sourceType {
	case "mock_interview", "interview", "":
		saved, err = s.extractAndSaveMockInterviewMemories(r.Context(), sourceID)
	case "practice", "soft_skills":
		saved, err = s.extractAndSavePracticeMemories(r.Context(), sourceID)
	default:
		http.Error(w, "unsupported source_type", http.StatusBadRequest)
		return
	}
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}

	stats, _ := s.repo.GetMemoryStats()
	writeJSON(w, http.StatusOK, map[string]any{
		"extracted": saved,
		"count":     len(saved),
		"stats":     stats,
	})
}

func (s *Server) loadLearnedMemoriesForPrompt(focus string, maxChars int) ([]models.CandidateMemory, string) {
	items, err := s.repo.ListMemories("", "", false, false, 60)
	if err != nil || len(items) == 0 {
		return nil, ""
	}
	return items, memory.BuildLearnedMemoryPromptBlock(items, focus, maxChars)
}

func (s *Server) extractAndSaveMockInterviewMemories(ctx context.Context, interviewID string) ([]models.CandidateMemory, error) {
	rec, err := s.repo.GetMockInterview(interviewID)
	if err != nil {
		return nil, err
	}
	var lines []string
	candWords := 0
	for _, t := range rec.Transcript {
		if t.Speaker == "system" {
			continue
		}
		label := "Interviewer"
		if t.Speaker == "candidate" {
			label = "Candidate"
			candWords += len(strings.Fields(t.Text))
		}
		lines = append(lines, fmt.Sprintf("%s: %s", label, t.Text))
	}
	if strings.TrimSpace(rec.WorkspaceText) != "" {
		lines = append(lines, "\n[Candidate Scratchpad / Code]\n"+truncateText(rec.WorkspaceText, 4000))
		candWords += len(strings.Fields(rec.WorkspaceText))
	}
	if candWords < 15 {
		return []models.CandidateMemory{}, nil
	}
	return s.runMemoryExtraction(ctx, "mock_interview", interviewID, rec.CompanyName, rec.Role, rec.InterviewFocus, strings.Join(lines, "\n"))
}

func (s *Server) extractAndSavePracticeMemories(ctx context.Context, practiceID string) ([]models.CandidateMemory, error) {
	sess, err := s.repo.GetPracticeSession(practiceID)
	if err != nil {
		return nil, err
	}
	var lines []string
	candWords := 0
	for _, t := range sess.Turns {
		if t.Speaker == "system" {
			continue
		}
		who := nonEmptyOr(t.Label, t.Speaker)
		if t.Speaker == "candidate" {
			candWords += len(strings.Fields(t.Text))
		}
		lines = append(lines, fmt.Sprintf("%s: %s", who, t.Text))
	}
	if strings.TrimSpace(sess.SubmissionText) != "" {
		lines = append(lines, "Candidate Submission: "+sess.SubmissionText)
		candWords += len(strings.Fields(sess.SubmissionText))
	}
	if candWords < 15 {
		return []models.CandidateMemory{}, nil
	}
	return s.runMemoryExtraction(ctx, "practice", practiceID, string(sess.ModuleID), sess.ActivityType, sess.Topic, strings.Join(lines, "\n"))
}

func (s *Server) runMemoryExtraction(ctx context.Context, sourceType, sourceID, company, role, focus, transcriptText string) ([]models.CandidateMemory, error) {
	if s.agentPool == nil || strings.TrimSpace(transcriptText) == "" {
		return nil, nil
	}
	existing, _ := s.repo.ListMemories("", "", false, false, 40)
	sys, prompt := memory.BuildExtractionPrompt(sourceType, company, role, focus, transcriptText, existing)

	runCtx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()

	res, err := s.agentPool.RunTurn(runCtx, agent.Options{
		SystemPreamble: sys,
		Prompt:         prompt,
		Cwd:            filepath.Dir(s.profilePath),
	}, func(agent.Event) {})
	if err != nil || res == nil || strings.TrimSpace(res.Response) == "" {
		if err != nil {
			return nil, err
		}
		return nil, fmt.Errorf("memory extractor returned empty response")
	}

	parsed, err := memory.ParseExtractionResponse(res.Response, sourceType, sourceID)
	if err != nil {
		return nil, err
	}
	saved := make([]models.CandidateMemory, 0, len(parsed))
	for i := range parsed {
		item := parsed[i]
		if up, _, upErr := s.repo.UpsertMemoryBySubject(&item); upErr == nil && up != nil {
			saved = append(saved, *up)
		}
	}
	return saved, nil
}

func (s *Server) handleInterviewSessionMemory(w http.ResponseWriter, r *http.Request, sessionID string) {
	textSess := s.getTextInterview(sessionID)
	var liveSess *interview.Session
	if textSess == nil {
		var err error
		liveSess, err = s.interviewMgr.Get(sessionID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
	}

	switch r.Method {
	case http.MethodGet:
		learned, _ := s.repo.ListMemories("", "", false, false, 30)
		var pinned []string
		var liveFile string
		if textSess != nil {
			textSess.mu.Lock()
			pinned = append([]string(nil), textSess.pinnedFacts...)
			textSess.mu.Unlock()
		} else if liveSess != nil {
			pinned = liveSess.PinnedFacts()
			liveFile = "authorized/session_memory.md"
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"learned_memories": learned,
			"pinned_facts":     pinned,
			"live_memory_file": liveFile,
		})

	case http.MethodPost:
		var req sessionMemoryPinRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		factText := strings.TrimSpace(req.Text)
		subj := strings.TrimSpace(req.Subject)
		if factText == "" && subj == "" {
			http.Error(w, "text or subject is required", http.StatusBadRequest)
			return
		}
		if subj == "" {
			subj = factText
			if len(subj) > 64 {
				subj = strings.TrimSpace(subj[:64])
			}
		}
		if factText == "" {
			factText = subj
		}
		pinnedVal := true
		if req.Pinned != nil {
			pinnedVal = *req.Pinned
		}
		cat := req.Category
		if cat == "" {
			cat = models.MemoryProject
		}
		now := time.Now().UTC()
		saved, _, err := s.repo.UpsertMemoryBySubject(&models.CandidateMemory{
			Category:        cat,
			Subject:         subj,
			Summary:         factText,
			Details:         req.Details,
			FollowUps:       req.FollowUps,
			WeakSpots:       req.WeakSpots,
			SourceType:      "mock_interview",
			SourceID:        sessionID,
			Pinned:          pinnedVal,
			LastDiscussedAt: &now,
		})
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		anchorLine := factText
		if subj != "" && !strings.EqualFold(subj, factText) {
			anchorLine = subj + ": " + factText
		}
		if textSess != nil {
			textSess.mu.Lock()
			textSess.pinnedFacts = append(textSess.pinnedFacts, anchorLine)
			if req.RemindAgent {
				textSess.turns = append(textSess.turns, models.InterviewTurn{
					Seq:       len(textSess.turns) + 1,
					Speaker:   "candidate",
					Text:      "[Memory Anchor] " + anchorLine,
					Timestamp: time.Now().UnixMilli(),
				})
			}
			pinnedSnapshot := append([]string(nil), textSess.pinnedFacts...)
			textSess.mu.Unlock()
			writeJSON(w, http.StatusOK, map[string]any{
				"memory":       saved,
				"pinned_facts": pinnedSnapshot,
			})
			return
		}

		if err := liveSess.SendMemoryAnchor(anchorLine, req.RemindAgent); err != nil {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"memory":       saved,
			"pinned_facts": liveSess.PinnedFacts(),
		})

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handlePracticeSessionMemory(w http.ResponseWriter, r *http.Request, id string) {
	sess, err := s.repo.GetPracticeSession(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	var liveSess *interview.Session
	if sess.VoiceSessionID != "" && s.interviewMgr != nil {
		if ls, gErr := s.interviewMgr.Get(sess.VoiceSessionID); gErr == nil {
			liveSess = ls
		}
	}

	switch r.Method {
	case http.MethodGet:
		learned, _ := s.repo.ListMemories("", "", false, false, 30)
		var pinned []string
		if liveSess != nil {
			pinned = liveSess.PinnedFacts()
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"learned_memories": learned,
			"pinned_facts":     pinned,
		})

	case http.MethodPost:
		var req sessionMemoryPinRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		factText := strings.TrimSpace(req.Text)
		subj := strings.TrimSpace(req.Subject)
		if factText == "" && subj == "" {
			http.Error(w, "text or subject is required", http.StatusBadRequest)
			return
		}
		if subj == "" {
			subj = factText
			if len(subj) > 64 {
				subj = strings.TrimSpace(subj[:64])
			}
		}
		if factText == "" {
			factText = subj
		}
		pinnedVal := true
		if req.Pinned != nil {
			pinnedVal = *req.Pinned
		}
		cat := req.Category
		if cat == "" {
			cat = models.MemoryProject
		}
		now := time.Now().UTC()
		saved, _, upErr := s.repo.UpsertMemoryBySubject(&models.CandidateMemory{
			Category:        cat,
			Subject:         subj,
			Summary:         factText,
			Details:         req.Details,
			FollowUps:       req.FollowUps,
			WeakSpots:       req.WeakSpots,
			SourceType:      "practice",
			SourceID:        id,
			Pinned:          pinnedVal,
			LastDiscussedAt: &now,
		})
		if upErr != nil {
			http.Error(w, upErr.Error(), http.StatusBadRequest)
			return
		}

		anchorLine := factText
		if subj != "" && !strings.EqualFold(subj, factText) {
			anchorLine = subj + ": " + factText
		}

		if liveSess != nil {
			_ = liveSess.SendMemoryAnchor(anchorLine, req.RemindAgent)
			writeJSON(w, http.StatusOK, map[string]any{
				"memory":       saved,
				"pinned_facts": liveSess.PinnedFacts(),
			})
			return
		}

		mergedCtx := strings.TrimSpace(sess.PromptContext)
		if mergedCtx != "" {
			mergedCtx += "\n"
		}
		mergedCtx += "[Pinned Memory Anchor] " + anchorLine
		_ = s.repo.UpdatePracticePromptContext(id, mergedCtx)

		writeJSON(w, http.StatusOK, map[string]any{
			"memory":       saved,
			"pinned_facts": []string{anchorLine},
		})

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}
