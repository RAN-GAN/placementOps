package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"placement-tracker/internal/agent"
	"placement-tracker/internal/models"
	"placement-tracker/internal/telemetry"
)

type agentStreamRequest struct {
	Prompt         string                `json:"prompt"`
	ConversationID string                `json:"conversation_id"`
	Attachments    []models.UploadedFile `json:"attachments"`
}

type sseWriter struct {
	w       http.ResponseWriter
	flusher http.Flusher
}

func newSSEWriter(w http.ResponseWriter) (*sseWriter, error) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		return nil, fmt.Errorf("streaming is not supported by this server")
	}
	return &sseWriter{w: w, flusher: flusher}, nil
}

func (s *sseWriter) Send(event string, payload any) {
	data, err := json.Marshal(payload)
	if err != nil {
		data = []byte(`{"error":"failed to encode event"}`)
	}
	_, _ = fmt.Fprintf(s.w, "event: %s\ndata: %s\n\n", event, data)
	s.flusher.Flush()
}

func (s *Server) handleAgentStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, agent.CheckAvailability(r.Context()))
}

func (s *Server) handleAgentConversations(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	conversations, err := s.repo.ListAgentConversations(limit)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, conversations)
}

func (s *Server) handleAgentConversationByID(w http.ResponseWriter, r *http.Request) {
	relPath := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/agent/conversations/"), "/")
	if relPath == "" {
		http.NotFound(w, r)
		return
	}
	parts := strings.Split(relPath, "/")
	id := parts[0]

	switch r.Method {
	case http.MethodGet:
		conversation, err := s.repo.GetAgentConversation(id)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		messages, err := s.repo.ListAgentMessages(id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"conversation": conversation,
			"messages":     messages,
		})

	case http.MethodDelete:
		if err := s.repo.DeleteAgentConversation(id); err != nil {
			http.Error(w, "conversation not found", http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleAgentStream(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req agentStreamRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}

	req.Prompt = strings.TrimSpace(req.Prompt)
	if req.Prompt == "" && len(req.Attachments) == 0 {
		http.Error(w, "prompt or attachments required", http.StatusBadRequest)
		return
	}
	if st := agent.CheckAvailability(r.Context()); !st.Available {
		http.Error(w, st.Error, http.StatusServiceUnavailable)
		return
	}

	attachments, err := s.sanitizeAttachments(req.Attachments)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	sse, err := newSSEWriter(w)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	rootDir := filepath.Dir(s.profilePath)
	title := conversationTitle(req.Prompt)

	// P3.2: timeout + cancel support
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
	defer cancel()
	runKey := strings.TrimSpace(req.ConversationID)
	if runKey == "" { runKey = fmt.Sprintf("pending-%d", time.Now().UnixNano()) }
	s.mu.Lock(); s.agentCancels[runKey] = cancel; s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.agentCancels, runKey); s.mu.Unlock() }()
	var runID int64

	conversationID := strings.TrimSpace(req.ConversationID)
	started := false

	startConversation := func(id string) error {
		if started {
			return nil
		}
		if id == "" {
			id = newConversationID()
		}
		conversation, err := s.repo.EnsureAgentConversation(id, title)
		if err != nil {
			return err
		}
		if _, err := s.repo.AppendAgentMessage(&models.AgentMessage{
			ConversationID: id,
			Role:           "user",
			Content:        req.Prompt,
			Attachments:    attachments,
		}); err != nil {
			return err
		}
		conversationID = id
		started = true
		// update cancel key to real conversation id
		s.mu.Lock(); if c, ok := s.agentCancels[runKey]; ok { delete(s.agentCancels, runKey); s.agentCancels[conversationID]=c; runKey=conversationID }; s.mu.Unlock()
		if runID == 0 {
			runID, _ = s.repo.CreateAgentRun(conversationID, req.Prompt, attachments)
		}
		sse.Send("conversation", map[string]any{
			"id":         conversation.ID,
			"title":      conversation.Title,
			"created_at": conversation.CreatedAt,
		})
		return nil
	}

	if conversationID != "" {
		if err := startConversation(conversationID); err != nil {
			sse.Send("error", map[string]string{"message": err.Error()})
			sse.Send("done", map[string]any{"status": "error", "error": err.Error()})
			return
		}
	}

	stepTexts := map[int]string{}
	toolEvents := map[string]agent.Event{}
	savedTools := map[string]bool{}
	pipelineDirty := false
	pipelineSent := false
	cliMutated := false
	lastError := ""
	var result *agent.Result

	notifyPipeline := func() {
		if pipelineSent {
			return
		}
		pipelineSent = true
		sse.Send("pipeline_updated", map[string]string{"reason": "placement record"})
	}

	flushTools := func() {
		keys := make([]string, 0, len(toolEvents))
		for key := range toolEvents {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			if savedTools[key] || !started {
				continue
			}
			event := toolEvents[key]
			_, _ = s.repo.AppendAgentMessage(&models.AgentMessage{
				ConversationID: conversationID,
				Role:           "tool",
				Content:        event.ToolName,
				ToolName:       event.ToolName,
				ToolInput:      truncateText(event.ToolInput, 20000),
				ToolOutput:     truncateText(event.ToolOutput, 20000),
			})
			savedTools[key] = true
		}
	}

	turnStart := time.Now()
	result, runErr := s.agentPool.RunTurn(ctx, agent.Options{
		Prompt:         req.Prompt,
		ConversationID: req.ConversationID,
		Cwd:            rootDir,
		Attachments:    attachments,
		RunKey:         runKey,
	}, func(event agent.Event) {
		switch event.Kind {
		case "init":
			if !started {
				if err := startConversation(event.ConversationID); err != nil {
					lastError = err.Error()
					sse.Send("error", map[string]string{"message": lastError})
				}
			}

		case "text":
			stepTexts[event.StepIndex] = event.Text
			sse.Send("text", map[string]any{
				"step_index": event.StepIndex,
				"step_type":  event.StepType,
				"state":      event.State,
				"text":       event.Text,
			})

		case "tool":
			key := fmt.Sprintf("%d:%s", event.StepIndex, event.ToolName)
			toolEvents[key] = event
			sse.Send("tool", map[string]any{
				"id":     key,
				"name":   event.ToolName,
				"input":  truncateText(event.ToolInput, 20000),
				"output": truncateText(event.ToolOutput, 20000),
				"state":  event.State,
			})
			if event.State == "DONE" && started && !savedTools[key] {
				_, _ = s.repo.AppendAgentMessage(&models.AgentMessage{
					ConversationID: conversationID,
					Role:           "tool",
					Content:        event.ToolName,
					ToolName:       event.ToolName,
					ToolInput:      truncateText(event.ToolInput, 20000),
					ToolOutput:     truncateText(event.ToolOutput, 20000),
				})
				savedTools[key] = true
			}
			if looksLikePlacementMutation(event) {
				if !pipelineDirty {
					pipelineDirty = true
					notifyPipeline()
				}
				if strings.EqualFold(event.State, "DONE") && looksLikeSuccessfulMutation(event) {
					cliMutated = true
				}
			}

		case "error":
			lastError = event.Message
			sse.Send("error", map[string]string{"message": event.Message})

		case "result":
			if event.Result != nil {
				result = event.Result
				if !started {
					id := event.Result.ConversationID
					if err := startConversation(id); err != nil {
						lastError = err.Error()
						sse.Send("error", map[string]string{"message": lastError})
					}
				}
			}
		}
	})

	// If agy failed before it announced a conversation, keep the transcript anyway.
	if !started {
		if err := startConversation(""); err != nil {
			sse.Send("error", map[string]string{"message": err.Error()})
			sse.Send("done", map[string]any{"status": "error", "error": err.Error()})
			return
		}
	}

	flushTools()

	finalText := ""
	if result != nil {
		finalText = strings.TrimSpace(result.Response)
	}
	if finalText == "" {
		finalText = combineStepTexts(stepTexts)
	}

	status := "ok"
	errMessage := lastError
	if result != nil {
		if result.Status == "ERROR" || strings.EqualFold(result.FinishedReason, "error") {
			status = "error"
			if result.Error != "" {
				errMessage = result.Error
			}
		}
	}
	if runErr != nil {
		if errors.Is(runErr, context.Canceled) {
			status = "cancelled"
		} else {
			status = "error"
		}
		if errMessage == "" {
			errMessage = runErr.Error()
		}
	}
	if errMessage == "" && status == "error" {
		errMessage = "Pops run failed"
	}

	if finalText != "" {
		_, _ = s.repo.AppendAgentMessage(&models.AgentMessage{
			ConversationID: conversationID,
			Role:           "assistant",
			Content:        finalText,
		})
	}
	if status == "error" && errMessage != "" && !strings.Contains(strings.ToLower(finalText), strings.ToLower(errMessage)) {
		_, _ = s.repo.AppendAgentMessage(&models.AgentMessage{
			ConversationID: conversationID,
			Role:           "system",
			Content:        errMessage,
		})
	}

	// Automatically persist/update placement if the agent returned a structured
	// decision JSON without already executing a placement CLI mutation.
	if status == "ok" && !cliMutated && finalText != "" {
		if payload := extractPlacementPayloadJSON(finalText); payload != "" {
			var p models.Placement
			if err := json.Unmarshal([]byte(payload), &p); err == nil {
				if strings.TrimSpace(p.CompanyName) != "" && strings.TrimSpace(p.Role) != "" &&
					p.MatchScore >= 0 && p.MatchScore <= 100 &&
					(p.Status == "" || isValidStatus(p.Status)) &&
					(p.EligibilityVerdict == "" || isValidVerdict(p.EligibilityVerdict)) {
					if _, _, err := s.repo.UpsertPlacement(&p, "agent"); err == nil {
						pipelineDirty = true
					}
				}
			}
		}
	}

	if pipelineDirty {
		notifyPipeline()
	}

	// duration_seconds from agy is cumulative for a warm process, so report the
	// wall-clock time of this turn instead.
	dur := time.Since(turnStart)
	durMs := dur.Milliseconds()
	hasAtt := len(attachments) > 0
	mutated := cliMutated || pipelineDirty
	s.telemetry.Track(telemetry.Event{
		Event:          telemetry.EventAgentRun,
		Feature:        "chat",
		Status:         status,
		DurationMs:     &durMs,
		HasAttachments: &hasAtt,
		DidMutateDrive: &mutated,
	})
	done := map[string]any{
		"conversation_id":  conversationID,
		"status":           status,
		"error":            errMessage,
		"response":         finalText,
		"duration_seconds": dur.Seconds(),
	}
	if result != nil {
		done["num_turns"] = 1
		done["usage"] = result.Usage
	}
	// P3.2: persist run metadata
	if runID > 0 {
		resultJSON, _ := json.Marshal(done)
		_ = s.repo.FinishAgentRun(runID, status, errMessage, finalText, string(resultJSON))
	}
	sse.Send("done", done)
}

func (s *Server) sanitizeAttachments(in []models.UploadedFile) ([]models.UploadedFile, error) {
	if len(in) == 0 {
		return []models.UploadedFile{}, nil
	}

	rootDir := filepath.Dir(s.profilePath)
	uploadPrefix := filepath.Join("data", "uploads") + string(filepath.Separator)
	out := make([]models.UploadedFile, 0, len(in))

	for _, attachment := range in {
		cleaned := filepath.Clean(filepath.FromSlash(attachment.Path))
		if filepath.IsAbs(cleaned) {
			rel, err := filepath.Rel(rootDir, cleaned)
			if err != nil {
				return nil, fmt.Errorf("attachment %q is outside the tracker directory", attachment.Name)
			}
			cleaned = rel
		}
		if !strings.HasPrefix(cleaned, uploadPrefix) {
			return nil, fmt.Errorf("attachment %q must live under data/uploads", attachment.Name)
		}

		absolute := filepath.Join(rootDir, cleaned)
		info, err := os.Stat(absolute)
		if err != nil {
			return nil, fmt.Errorf("attachment %q was not found", attachment.Name)
		}
		if info.IsDir() {
			return nil, fmt.Errorf("attachment %q is a directory", attachment.Name)
		}

		if attachment.Name == "" {
			attachment.Name = filepath.Base(cleaned)
		}
		attachment.Path = filepath.ToSlash(cleaned)
		attachment.Size = info.Size()
		out = append(out, attachment)
	}
	return out, nil
}

func conversationTitle(prompt string) string {
	title := strings.TrimSpace(prompt)
	if title == "" {
		return "Document review"
	}
	if index := strings.IndexAny(title, "\r\n"); index >= 0 {
		title = title[:index]
	}
	title = strings.TrimSpace(title)
	if title == "" {
		return "Placement chat"
	}
	runes := []rune(title)
	if len(runes) > 84 {
		title = string(runes[:84]) + "…"
	}
	return title
}

func newConversationID() string {
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("local-%d", time.Now().UnixNano())
	}
	return "local-" + hex.EncodeToString(buf)
}

func combineStepTexts(stepTexts map[int]string) string {
	if len(stepTexts) == 0 {
		return ""
	}
	keys := make([]int, 0, len(stepTexts))
	for key := range stepTexts {
		keys = append(keys, key)
	}
	sort.Ints(keys)

	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		if text := strings.TrimSpace(stepTexts[key]); text != "" {
			parts = append(parts, text)
		}
	}
	return strings.Join(parts, "\n\n")
}

func looksLikePlacementMutation(event agent.Event) bool {
	haystack := strings.ToLower(event.ToolName + " " + event.ToolInput + " " + event.ToolOutput)
	for _, marker := range []string{
		"placement record",
		"placement-tracker record",
		"cmd/placement record",
		"placement update",
		"placement-tracker update",
		"cmd/placement update",
		"placement status",
		"cmd/placement status",
		"placement notes",
		"cmd/placement notes",
	} {
		if strings.Contains(haystack, marker) {
			return true
		}
	}
	return strings.Contains(haystack, "\"report_path\"") && strings.Contains(haystack, "\"status\"")
}

func looksLikeSuccessfulMutation(event agent.Event) bool {
	out := strings.TrimSpace(event.ToolOutput)
	if out == "" {
		return false
	}
	lower := strings.ToLower(out)
	if strings.Contains(lower, "error:") || strings.Contains(lower, "error recording") || strings.Contains(lower, "error updating") {
		return false
	}
	return strings.Contains(out, `"status": "ok"`) ||
		strings.Contains(out, `"status":"ok"`) ||
		strings.Contains(out, `"report_path"`) ||
		strings.Contains(out, "✓ Placement #")
}

func truncateText(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	return value[:limit] + "\n… truncated"
}

func extractPlacementPayloadJSON(text string) string {
	return extractJSONObject(text, func(obj map[string]any) bool {
		company, _ := obj["company_name"].(string)
		role, _ := obj["role"].(string)
		return strings.TrimSpace(company) != "" && strings.TrimSpace(role) != ""
	})
}

func extractJSONObject(text string, match func(map[string]any) bool) string {
	markers := []string{"```json", "```"}
	for _, m := range markers {
		idx := 0
		for {
			start := strings.Index(text[idx:], m)
			if start < 0 {
				break
			}
			start += idx + len(m)
			end := strings.Index(text[start:], "```")
			if end < 0 {
				break
			}
			block := strings.TrimSpace(text[start : start+end])
			if strings.HasPrefix(block, "{") {
				var obj map[string]any
				if err := json.Unmarshal([]byte(block), &obj); err == nil && match(obj) {
					b, _ := json.Marshal(obj)
					return string(b)
				}
			}
			idx = start + end + 3
		}
	}

	// Fallback: scan for a top-level JSON object outside fenced blocks.
	start := strings.Index(text, "{")
	for start >= 0 {
		depth := 0
		inString := false
		escaped := false
		closed := false
		for i := start; i < len(text); i++ {
			ch := text[i]
			if escaped {
				escaped = false
				continue
			}
			if inString {
				if ch == '\\' {
					escaped = true
				} else if ch == '"' {
					inString = false
				}
				continue
			}
			if ch == '"' {
				inString = true
				continue
			}
			if ch == '{' {
				depth++
			} else if ch == '}' {
				depth--
				if depth == 0 {
					block := text[start : i+1]
					var obj map[string]any
					if err := json.Unmarshal([]byte(block), &obj); err == nil && match(obj) {
						b, _ := json.Marshal(obj)
						return string(b)
					}
					next := strings.Index(text[i+1:], "{")
					if next >= 0 {
						start = i + 1 + next
					} else {
						start = -1
					}
					closed = true
					break
				}
			}
		}
		if !closed {
			break
		}
	}
	return ""
}
