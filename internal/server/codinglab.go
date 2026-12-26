package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/gorilla/websocket"
	"placement-tracker/internal/agent"
	"placement-tracker/internal/codinglab"
)

const codingLabTokenHeader = "X-CodingLab-Token"

var codingLabWSUpgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 16384,
	CheckOrigin:     isAllowedInterviewOrigin,
}

func (s *Server) codingLabOriginGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isAllowedInterviewOrigin(r) {
			http.Error(w, "forbidden origin", http.StatusForbidden)
			return
		}
		origin := strings.TrimSpace(r.Header.Get("Origin"))
		if origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, "+codingLabTokenHeader)
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusOK)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) codingLabHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/codinglab/status", s.handleCodingLabStatus)
	mux.HandleFunc("/api/codinglab/docker/setup", s.handleCodingLabDockerSetup)
	mux.HandleFunc("/api/codinglab/challenges", s.handleCodingLabChallenges)
	mux.HandleFunc("/api/codinglab/sessions", s.handleCodingLabSessions)
	mux.HandleFunc("/api/codinglab/sessions/", s.handleCodingLabSessionRoutes)
	return s.codingLabOriginGuard(mux)
}

func (s *Server) handleCodingLabStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, s.codingLabMgr.CheckStatus(r.Context()))
}

func (s *Server) handleCodingLabDockerSetup(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	res := codinglab.SetupDocker(r.Context())
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleCodingLabChallenges(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	list, err := s.codingLabMgr.Registry().List()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if list == nil {
		list = []*codinglab.Manifest{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCodingLabSessions(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, s.codingLabMgr.ListSessions())
	case http.MethodPost:
		var req struct {
			ChallengeID string `json:"challenge_id"`
			Version     string `json:"version"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		req.ChallengeID = strings.TrimSpace(req.ChallengeID)
		req.Version = strings.TrimSpace(req.Version)
		if req.ChallengeID == "" {
			http.Error(w, "challenge_id is required", http.StatusBadRequest)
			return
		}
		sess, err := s.codingLabMgr.CreateSession(req.ChallengeID, req.Version)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{
			"session": sess.PublicCopy(),
			"token":   sess.Token,
		})
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) authCodingLabSession(w http.ResponseWriter, r *http.Request, sessionID string) (*codinglab.Session, bool) {
	token := strings.TrimSpace(r.Header.Get(codingLabTokenHeader))
	if token == "" {
		token = strings.TrimSpace(r.URL.Query().Get("token"))
	}
	sess, err := s.codingLabMgr.AuthenticateSession(sessionID, token)
	if err != nil {
		if errors.Is(err, codinglab.ErrSessionNotFound) {
			http.Error(w, err.Error(), http.StatusNotFound)
		} else {
			http.Error(w, err.Error(), http.StatusUnauthorized)
		}
		return nil, false
	}
	return sess, true
}

func (s *Server) handleCodingLabSessionRoutes(w http.ResponseWriter, r *http.Request) {
	trimmed := strings.TrimPrefix(r.URL.Path, "/api/codinglab/sessions/")
	parts := strings.SplitN(trimmed, "/", 2)
	sessionID := strings.TrimSpace(parts[0])
	if sessionID == "" {
		http.NotFound(w, r)
		return
	}
	sub := ""
	if len(parts) > 1 {
		sub = parts[1]
	}

	sess, ok := s.authCodingLabSession(w, r, sessionID)
	if !ok {
		return
	}

	switch sub {
	case "":
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		writeJSON(w, http.StatusOK, sess.PublicCopy())
	case "start":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		started, err := s.codingLabMgr.StartSession(r.Context(), sessionID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, http.StatusOK, started.PublicCopy())
	case "stop":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		stopped, err := s.codingLabMgr.StopSession(r.Context(), sessionID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, stopped.PublicCopy())
	case "tree":
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		wfs, err := sess.Workspace()
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		tree, err := wfs.Tree()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"files": tree})
	case "file":
		s.handleCodingLabFile(w, r, sess)
	case "file/rename":
		s.handleCodingLabFileRename(w, r, sess)
	case "mkdir":
		s.handleCodingLabMkdir(w, r, sess)
	case "tests/run":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		attempt, err := s.codingLabMgr.RunSessionTests(r.Context(), sessionID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, http.StatusOK, attempt)
	case "tests":
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		attempts, err := s.codingLabMgr.ListSessionTests(sessionID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"attempts": attempts})
	case "submit":
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		reportMD, patch, err := s.codingLabMgr.SubmitSession(r.Context(), sessionID, true)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		updated, _ := s.codingLabMgr.GetSession(sessionID)
		var pub any
		if updated != nil {
			pub = updated.PublicCopy()
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"session": pub,
			"report":  reportMD,
			"patch":   patch,
		})
	case "report":
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		reportMD, err := s.codingLabMgr.GetReport(sessionID)
		if err != nil {
			http.Error(w, "report not found", http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"report": reportMD})
	case "ws/terminal":
		s.handleCodingLabTerminalWS(w, r, sessionID)
	case "ws/logs":
		s.handleCodingLabLogsWS(w, r, sessionID)
	case "restart":
		s.handleCodingLabRestart(w, r, sessionID)
	case "assistant":
		s.handleCodingLabAssistant(w, r, sess)
	case "ws/events":
		s.handleCodingLabEventsWS(w, r, sess)
	default:
		http.NotFound(w, r)
	}
}

func (s *Server) handleCodingLabFile(w http.ResponseWriter, r *http.Request, sess *codinglab.Session) {
	wfs, err := sess.Workspace()
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	switch r.Method {
	case http.MethodGet:
		rel := r.URL.Query().Get("path")
		content, err := wfs.Read(rel)
		if err != nil {
			if errors.Is(err, codinglab.ErrPathForbidden) {
				http.Error(w, err.Error(), http.StatusForbidden)
				return
			}
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"path": rel, "content": content})
	case http.MethodPut:
		var body struct {
			Path    string `json:"path"`
			Content string `json:"content"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(&body); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		if err := wfs.Write(body.Path, body.Content); err != nil {
			if errors.Is(err, codinglab.ErrPathForbidden) {
				http.Error(w, err.Error(), http.StatusForbidden)
				return
			}
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		sess.LogFileSaved(body.Path)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": body.Path})
	case http.MethodDelete:
		rel := r.URL.Query().Get("path")
		if err := wfs.Delete(rel); err != nil {
			if errors.Is(err, codinglab.ErrPathForbidden) {
				http.Error(w, err.Error(), http.StatusForbidden)
				return
			}
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": rel})
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleCodingLabFileRename(w http.ResponseWriter, r *http.Request, sess *codinglab.Session) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	wfs, err := sess.Workspace()
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	var body struct {
		OldPath string `json:"old_path"`
		NewPath string `json:"new_path"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}
	if err := wfs.Rename(body.OldPath, body.NewPath); err != nil {
		if errors.Is(err, codinglab.ErrPathForbidden) {
			http.Error(w, err.Error(), http.StatusForbidden)
			return
		}
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleCodingLabMkdir(w http.ResponseWriter, r *http.Request, sess *codinglab.Session) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	wfs, err := sess.Workspace()
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	var body struct {
		Path string `json:"path"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}
	if err := wfs.Mkdir(body.Path); err != nil {
		if errors.Is(err, codinglab.ErrPathForbidden) {
			http.Error(w, err.Error(), http.StatusForbidden)
			return
		}
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": body.Path})
}

type terminalWSMessage struct {
	Type string `json:"type"` // input | resize
	Data string `json:"data,omitempty"`
	Cols uint16 `json:"cols,omitempty"`
	Rows uint16 `json:"rows,omitempty"`
}

func (s *Server) handleCodingLabTerminalWS(w http.ResponseWriter, r *http.Request, sessionID string) {
	conn, err := codingLabWSUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	service := strings.TrimSpace(r.URL.Query().Get("service"))
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	ptyProc, err := s.codingLabMgr.OpenTerminal(ctx, sessionID, service, 100, 28)
	if err != nil {
		_ = conn.WriteJSON(map[string]string{"type": "error", "data": err.Error()})
		return
	}
	defer func() {
		ptyProc.Terminate()
		_ = ptyProc.Close()
		_ = ptyProc.Wait()
	}()

	done := make(chan struct{})
	go func() {
		defer close(done)
		buf := make([]byte, 8192)
		for {
			n, readErr := ptyProc.Read(buf)
			if n > 0 {
				if err := conn.WriteMessage(websocket.BinaryMessage, buf[:n]); err != nil {
					return
				}
			}
			if readErr != nil {
				if !ptyProc.IsBenignReadErr(readErr) {
					_ = conn.WriteJSON(map[string]string{"type": "error", "data": readErr.Error()})
				}
				return
			}
		}
	}()

	for {
		mt, payload, readErr := conn.ReadMessage()
		if readErr != nil {
			cancel()
			break
		}
		if mt == websocket.BinaryMessage {
			_, _ = ptyProc.Write(payload)
			continue
		}
		var msg terminalWSMessage
		if err := json.Unmarshal(payload, &msg); err != nil {
			_, _ = ptyProc.Write(payload)
			continue
		}
		switch msg.Type {
		case "resize":
			_ = ptyProc.Resize(msg.Cols, msg.Rows)
		case "input":
			_, _ = ptyProc.Write([]byte(msg.Data))
		}
	}
	<-done
}

func (s *Server) handleCodingLabLogsWS(w http.ResponseWriter, r *http.Request, sessionID string) {
	conn, err := codingLabWSUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	service := strings.TrimSpace(r.URL.Query().Get("service"))
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	stream, err := s.codingLabMgr.OpenLogs(ctx, sessionID, service, 200)
	if err != nil {
		_ = conn.WriteJSON(map[string]string{"type": "error", "data": err.Error()})
		return
	}
	defer stream.Close()

	// Detect client disconnect to terminate log tailing promptly.
	go func() {
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				cancel()
				_ = stream.Close()
				return
			}
		}
	}()

	buf := make([]byte, 8192)
	for {
		n, readErr := stream.Read(buf)
		if n > 0 {
			if err := conn.WriteJSON(map[string]string{"type": "log", "data": string(buf[:n])}); err != nil {
				return
			}
		}
		if readErr != nil {
			return
		}
	}
}

func (s *Server) handleCodingLabRestart(w http.ResponseWriter, r *http.Request, sessionID string) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Service string `json:"service"`
	}
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&body)
	if err := s.codingLabMgr.RestartService(r.Context(), sessionID, body.Service); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "service": body.Service})
}

func (s *Server) handleCodingLabAssistant(w http.ResponseWriter, r *http.Request, sess *codinglab.Session) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"messages": sess.AssistantHistory()})
	case http.MethodPost:
		if s.agentPool == nil {
			http.Error(w, "AI coach unavailable (agent runner not configured)", http.StatusServiceUnavailable)
			return
		}
		var body struct {
			Message    string `json:"message"`
			ActiveFile string `json:"active_file"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		userText := strings.TrimSpace(body.Message)
		if userText == "" {
			http.Error(w, "message is required", http.StatusBadRequest)
			return
		}

		attempts, _ := s.codingLabMgr.ListSessionTests(sess.ID)
		var latest *codinglab.TestAttempt
		if len(attempts) > 0 {
			latest = attempts[len(attempts)-1]
		}
		prompt := codinglab.BuildAssistantContext(sess, body.ActiveFile, latest, userText)

		ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
		defer cancel()

		res, err := s.agentPool.RunTurn(ctx, agent.Options{
			SystemPreamble: codinglab.AssistantPreamble,
			Prompt:         prompt,
			ConversationID: sess.AssistantConvID(),
			Cwd:            filepath.Dir(s.profilePath),
		}, func(agent.Event) {})
		if err != nil {
			http.Error(w, "coach unavailable: "+err.Error(), http.StatusBadGateway)
			return
		}
		if res == nil || strings.TrimSpace(res.Response) == "" {
			http.Error(w, "coach returned an empty response", http.StatusBadGateway)
			return
		}
		if strings.TrimSpace(res.ConversationID) != "" {
			sess.SetAssistantConvID(res.ConversationID)
		}

		userMsg := sess.AppendAssistantMessage("user", userText)
		replyMsg := sess.AppendAssistantMessage("assistant", res.Response)
		writeJSON(w, http.StatusOK, map[string]any{
			"user_message": userMsg,
			"reply":        replyMsg,
		})
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleCodingLabEventsWS(w http.ResponseWriter, r *http.Request, sess *codinglab.Session) {
	conn, err := codingLabWSUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	sess.ClientConnected()
	defer sess.ClientDisconnected()

	changesCh, unsub := sess.SubscribeChanges()
	defer unsub()

	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()

	// Send initial session snapshot.
	_ = conn.WriteJSON(map[string]any{
		"type":    "state",
		"session": sess.PublicCopy(),
	})

	// Reader goroutine detects client disconnect.
	disconnectCh := make(chan struct{})
	go func() {
		defer close(disconnectCh)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	}()

	for {
		select {
		case <-disconnectCh:
			return
		case paths, ok := <-changesCh:
			if !ok {
				return
			}
			if err := conn.WriteJSON(map[string]any{
				"type":  "files_changed",
				"paths": paths,
			}); err != nil {
				return
			}
		case <-ticker.C:
			if err := conn.WriteJSON(map[string]any{
				"type":    "state",
				"session": sess.PublicCopy(),
			}); err != nil {
				return
			}
		}
	}
}
