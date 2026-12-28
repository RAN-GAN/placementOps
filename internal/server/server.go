package server

import (
	"bytes"
	"context"
	"embed"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"placement-tracker/internal/agent"
	"placement-tracker/internal/codinglab"
	"placement-tracker/internal/db"
	"placement-tracker/internal/interview"
	"placement-tracker/internal/models"
	"placement-tracker/internal/telemetry"
	"placement-tracker/internal/updater"
)

//go:embed dist/*
var distFS embed.FS

type Server struct {
	repo              *db.Repository
	prepStore         *db.PrepStore
	profilePath       string
	port              int
	host              string
	mu                sync.Mutex
	httpServer        *http.Server
	agentCancels      map[string]context.CancelFunc
	agentPool         *agent.Pool
	interviewMgr      *interview.Manager
	codingLabMgr      *codinglab.Manager
	previewProxy      *codinglab.PreviewProxy
	codingEvalRunning map[string]bool
	textInterviews    map[string]*textInterviewSession
	disconnectTimers  map[string]*time.Timer
	wsDisconnectGrace time.Duration
	resumeConvIDs     map[int64]string
	telemetry         *telemetry.Client
	versionMu         sync.Mutex
	versionCache      *VersionStatus
	versionCheckedAt  time.Time
	versionCheckerCfg *updater.CheckerConfig
	updatingVersion   bool
	updateRunner      func(ctx context.Context) (*updater.ApplyResult, error)
	updateRestartHook func(res *updater.CheckResult)
	quitHook          func(pause bool)
}

// SetTelemetry attaches an optional anonymous telemetry client to the server.
func (s *Server) SetTelemetry(t *telemetry.Client) {
	s.telemetry = t
}

// SetQuitHook installs the callback invoked when a local client requests a
// graceful quit via POST /api/quit. The bool reports whether auto-start should
// also be paused for exam mode.
func (s *Server) SetQuitHook(fn func(pause bool)) {
	s.mu.Lock()
	s.quitHook = fn
	s.mu.Unlock()
}

// SetUpdateInstalledHook installs the callback invoked after a dashboard-triggered
// self-update installs a new executable so the running server can relaunch.
func (s *Server) SetUpdateInstalledHook(fn func(res *updater.CheckResult)) {
	s.mu.Lock()
	s.updateRestartHook = fn
	s.mu.Unlock()
}

func buildAgentExtraEnv(rootDir string, port int) []string {
	apiURL := fmt.Sprintf("http://127.0.0.1:%d", port)
	env := []string{
		"PLACEMENT_DATA_DIR=" + rootDir,
		"PLACEMENT_API_URL=" + apiURL,
	}

	var extraDirs []string
	if exe, err := os.Executable(); err == nil && exe != "" {
		extraDirs = append(extraDirs, filepath.Dir(exe))
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		extraDirs = append(extraDirs,
			filepath.Join(home, ".local", "bin"),
			filepath.Join(home, "bin"),
		)
	}
	if runtime.GOOS == "darwin" {
		extraDirs = append(extraDirs, "/opt/homebrew/bin", "/usr/local/bin")
	} else if runtime.GOOS == "windows" {
		if localAppData := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); localAppData != "" {
			extraDirs = append(extraDirs,
				filepath.Join(localAppData, "PlacementOps"),
				filepath.Join(localAppData, "agy", "bin"),
			)
		}
	}

	existingPath := os.Getenv("PATH")
	parts := make([]string, 0, len(extraDirs)+1)
	parts = append(parts, extraDirs...)
	if existingPath != "" {
		parts = append(parts, existingPath)
	}
	if len(parts) > 0 {
		env = append(env, "PATH="+strings.Join(parts, string(os.PathListSeparator)))
	}
	return env
}

func NewServer(repo *db.Repository, profilePath string, host string, port int) *Server {
	if host == "" {
		host = "127.0.0.1"
	}
	if port <= 0 {
		port = 8080
	}
	rootDir := filepath.Dir(profilePath)
	uploadsDir := filepath.Join(rootDir, "data", "uploads")
	_ = os.MkdirAll(uploadsDir, 0o755)
	extraEnv := buildAgentExtraEnv(rootDir, port)
	pool := agent.NewPool(agent.PoolConfig{
		Cwd:        rootDir,
		UploadsDir: uploadsDir,
		MaxWorkers: 3,
		IdleTTL:    10 * time.Minute,
		ExtraEnv:   extraEnv,
	})
	interviewMgr := interview.NewManager(interview.ManagerConfig{
		ExtraEnv:              extraEnv,
		EnableAutoStartSignal: true,
	})
	codingLabMgr := codinglab.NewManager(codinglab.ManagerConfig{
		DataDir:    rootDir,
		ServerPort: port,
		Repo:       repo,
	})
	codingLabMgr.SweepOrphansAsync()
	previewProxy := codinglab.NewPreviewProxy(codingLabMgr.ResolvePreview)
	return &Server{
		repo:          repo,
		profilePath:   profilePath,
		host:          host,
		port:          port,
		agentCancels:  map[string]context.CancelFunc{},
		agentPool:     pool,
		interviewMgr:  interviewMgr,
		codingLabMgr:  codingLabMgr,
		previewProxy:  previewProxy,
		resumeConvIDs: map[int64]string{},
	}
}

// Close releases background resources, including the HTTP server and warm agy workers.
func (s *Server) Close() {
	s.mu.Lock()
	httpSrv := s.httpServer
	s.httpServer = nil
	s.mu.Unlock()
	if httpSrv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_ = httpSrv.Shutdown(ctx)
		cancel()
	}
	if s.interviewMgr != nil {
		s.interviewMgr.Close()
	}
	if s.codingLabMgr != nil {
		s.codingLabMgr.Close()
	}
	if s.agentPool != nil {
		s.agentPool.Close()
	}
	if s.telemetry != nil {
		s.telemetry.Flush(500 * time.Millisecond)
	}
	s.mu.Lock()
	ps := s.prepStore
	s.prepStore = nil
	s.mu.Unlock()
	if ps != nil {
		_ = ps.Close()
	}
}

func (s *Server) Handler() http.Handler {
	_ = mime.AddExtensionType(".wasm", "application/wasm")
	mux := http.NewServeMux()

	// API Routes
	mux.HandleFunc("/api/health", s.handleHealth)
	mux.HandleFunc("/api/quit", s.handleQuit)
	mux.HandleFunc("/api/version", s.handleVersion)
	mux.HandleFunc("/api/version/update", s.handleVersionUpdate)
	mux.HandleFunc("/api/sync", s.handleSync)
	mux.HandleFunc("/api/placements", s.handlePlacements)
	mux.HandleFunc("/api/placements/record", s.handlePlacementRecord)
	mux.HandleFunc("/api/placements/", s.handlePlacementByID)
	mux.HandleFunc("/api/metrics", s.handleMetrics)
	mux.HandleFunc("/api/profile", s.handleProfile)
	mux.HandleFunc("/api/profile/resume", s.handleProfileResume)
	mux.HandleFunc("/api/onboarding/status", s.handleOnboardingStatus)
	mux.HandleFunc("/api/onboarding/parse-resume", s.handleOnboardingParseResume)
	mux.HandleFunc("/api/reports/", s.handleReportContent)
	mux.HandleFunc("/api/upload", s.handleUpload)
	mux.HandleFunc("/api/export/json", s.handleExportJSON)
	mux.HandleFunc("/api/export/csv", s.handleExportCSV)
	mux.HandleFunc("/api/agent/status", s.handleAgentStatus)
	mux.HandleFunc("/api/agent/stream", s.handleAgentStream)
	mux.HandleFunc("/api/agent/chat", s.handleAgentStream)
	mux.HandleFunc("/api/agent/cancel", s.handleAgentCancel)
	mux.HandleFunc("/api/agent/conversations", s.handleAgentConversations)
	mux.HandleFunc("/api/agent/conversations/", s.handleAgentConversationByID)
	mux.HandleFunc("/api/interview/status", s.handleInterviewStatus)
	mux.HandleFunc("/api/interview/sessions", s.handleInterviewSessions)
	mux.HandleFunc("/api/interview/sessions/", s.handleInterviewSessionRoutes)
	mux.HandleFunc("/api/interview/history", s.handleInterviewHistory)
	mux.HandleFunc("/api/interview/history/", s.handleInterviewHistoryByID)
	mux.HandleFunc("/api/practice/modules", s.handlePracticeModules)
	mux.HandleFunc("/api/practice/prompt", s.handlePracticePrompt)
	mux.HandleFunc("/api/practice/sessions", s.handlePracticeSessions)
	mux.HandleFunc("/api/practice/sessions/", s.handlePracticeSessionRoutes)
	mux.HandleFunc("/api/memory", s.handleMemories)
	mux.HandleFunc("/api/memory/extract", s.handleMemoryExtract)
	mux.HandleFunc("/api/memory/", s.handleMemoryByID)
	mux.HandleFunc("/api/resumes", s.handleResumes)
	mux.HandleFunc("/api/resumes/", s.handleResumeRoutes)
	mux.HandleFunc("/api/telemetry", s.handleTelemetrySettings)
	mux.HandleFunc("/api/telemetry/ping", s.handleTelemetryPing)

	// Optional Prep Hub Routes (enabled when prep.db is present)
	mux.HandleFunc("/api/prep/status", s.handlePrepStatus)
	mux.HandleFunc("/api/prep/runtimes", s.handlePrepRuntimes)
	mux.HandleFunc("/api/prep/runtimes/install", s.handlePrepRuntimeInstall)
	mux.HandleFunc("/api/prep/assets/", s.handlePrepAssets)
	mux.HandleFunc("/api/prep/mcq/tags", s.handlePrepMCQTags)
	mux.HandleFunc("/api/prep/mcq/assessments", s.handlePrepMCQAssessments)
	mux.HandleFunc("/api/prep/mcq/assessments/", s.handlePrepMCQAssessmentByID)
	mux.HandleFunc("/api/prep/mcq/practice", s.handlePrepMCQPractice)
	mux.HandleFunc("/api/prep/mcq/attempts", s.handlePrepMCQAttempts)
	mux.HandleFunc("/api/prep/coding", s.handlePrepCoding)
	mux.HandleFunc("/api/prep/coding/", s.handlePrepCodingRoutes)
	mux.HandleFunc("/api/prep/sql", s.handlePrepSQL)
	mux.HandleFunc("/api/prep/sql/", s.handlePrepSQLRoutes)
	mux.HandleFunc("/api/prep/courses", s.handlePrepCourses)
	mux.HandleFunc("/api/prep/courses/", s.handlePrepCourseBySlug)
	mux.HandleFunc("/api/prep/lessons/", s.handlePrepLessonRoutes)
	mux.HandleFunc("/api/prep/quizzes/", s.handlePrepQuizByID)
	mux.HandleFunc("/api/prep/companies", s.handlePrepCompanies)
	mux.HandleFunc("/api/prep/companies/", s.handlePrepCompanyRoutes)

	// Embedded SPA Static Files
	embeddedSub, err := fs.Sub(distFS, "dist")
	if err == nil {
		fileServer := http.FileServer(http.FS(embeddedSub))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				http.NotFound(w, r)
				return
			}
			cleanPath := path.Clean(r.URL.Path)
			if cleanPath == "/" {
				fileServer.ServeHTTP(w, r)
				return
			}
			trimmedPath := strings.TrimPrefix(cleanPath, "/")
			f, err := embeddedSub.Open(trimmedPath)
			if err == nil {
				_ = f.Close()
				fileServer.ServeHTTP(w, r)
				return
			}
			indexFile, err := embeddedSub.Open("index.html")
			if err != nil {
				http.NotFound(w, r)
				return
			}
			defer indexFile.Close()
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = io.Copy(w, indexFile)
		})
	}

	codingLab := s.codingLabHandler()
	spaCORS := corsMiddleware(mux)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Route *.localhost preview subdomains before SPA/CORS handlers.
		if s.previewProxy != nil && s.previewProxy.ServeIfPreview(w, r) {
			return
		}
		// Keep /api/codinglab/ outside wildcard CORS middleware.
		if strings.HasPrefix(r.URL.Path, "/api/codinglab/") || r.URL.Path == "/api/codinglab" {
			codingLab.ServeHTTP(w, r)
			return
		}
		spaCORS.ServeHTTP(w, r)
	})
}

func (s *Server) Start() error {
	addr := net.JoinHostPort(s.host, strconv.Itoa(s.port))
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	return s.StartListener(ln)
}

func (s *Server) StartListener(ln net.Listener) error {
	addr := ln.Addr().String()
	fmt.Printf("\n🚀 Web Dashboard running at http://%s\n", addr)
	if s.port == 80 {
		fmt.Printf("   URL: http://placement.localhost\n")
	} else {
		fmt.Printf("   URL: http://placement.localhost:%d\n", s.port)
	}
	fmt.Printf("   Press Ctrl+C to stop the server\n\n")

	httpSrv := &http.Server{
		Addr:              addr,
		Handler:           s.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	s.mu.Lock()
	s.httpServer = httpSrv
	s.mu.Unlock()

	if s.codingLabMgr != nil {
		s.codingLabMgr.SyncChallengesIfEmptyAsync()
	}

	// Modern Linux/macOS/Windows resolve *.localhost to ::1 (IPv6) as well as 127.0.0.1.
	// Bind [::1]:<port> alongside 127.0.0.1:<port> so http://placement.localhost works on IPv6 too.
	if s.host == "127.0.0.1" {
		if tcpAddr, ok := ln.Addr().(*net.TCPAddr); ok && tcpAddr.Port > 0 {
			if ln6, err6 := net.Listen("tcp6", net.JoinHostPort("::1", strconv.Itoa(tcpAddr.Port))); err6 == nil {
				go func() {
					_ = httpSrv.Serve(ln6)
				}()
			}
		}
	}

	err := httpSrv.Serve(ln)
	if err == http.ErrServerClosed {
		return nil
	}
	return err
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusOK)
			return
		}

		next.ServeHTTP(w, r)
	})
}

func (s *Server) handlePlacements(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		status := r.URL.Query().Get("status")
		search := r.URL.Query().Get("search")
		company := strings.TrimSpace(r.URL.Query().Get("company"))
		role := strings.TrimSpace(r.URL.Query().Get("role"))
		list, err := s.repo.ListPlacements(status, search)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if company != "" || role != "" {
			filtered := make([]models.Placement, 0, len(list))
			for _, p := range list {
				if company != "" && !strings.EqualFold(strings.TrimSpace(p.CompanyName), company) {
					continue
				}
				if role != "" && !strings.EqualFold(strings.TrimSpace(p.Role), role) {
					continue
				}
				filtered = append(filtered, p)
			}
			list = filtered
		}
		writeJSON(w, http.StatusOK, list)

	case http.MethodPost:
		var p models.Placement
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		if msg := validatePlacementPayload(&p); msg != "" {
			http.Error(w, msg, http.StatusBadRequest)
			return
		}
		if strings.TrimSpace(p.Source) == "" {
			p.Source = "web_manual"
		}
		isUpdate := p.ID > 0
		var saved *models.Placement
		var err error
		if isUpdate {
			saved, err = s.repo.MergeUpdatePlacement(p.ID, &p, p.Source)
		} else {
			saved, err = s.repo.AddPlacement(&p, p.Source)
		}
		if err != nil {
			http.Error(w, "failed to save placement: "+err.Error(), http.StatusInternalServerError)
			return
		}
		evName := telemetry.EventDriveCreated
		if isUpdate {
			evName = telemetry.EventDriveUpdated
		}
		s.telemetry.Track(telemetry.Event{
			Event:   evName,
			Source:  p.Source,
			Verdict: string(saved.EligibilityVerdict),
		})
		writeJSON(w, http.StatusCreated, saved)

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handlePlacementRecord(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var p models.Placement
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&p); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}
	if msg := validatePlacementPayloadFor(&p, p.ID == 0); msg != "" {
		http.Error(w, msg, http.StatusBadRequest)
		return
	}
	source := strings.TrimSpace(r.URL.Query().Get("source"))
	if source == "" {
		source = strings.TrimSpace(p.Source)
	}
	if source == "" {
		source = "agent"
	}
	saved, updated, err := s.repo.UpsertPlacement(&p, source)
	if err != nil {
		http.Error(w, "failed to record placement: "+err.Error(), http.StatusInternalServerError)
		return
	}
	status := http.StatusCreated
	if updated {
		status = http.StatusOK
	}
	evName := telemetry.EventDriveCreated
	if updated {
		evName = telemetry.EventDriveUpdated
	}
	s.telemetry.Track(telemetry.Event{
		Event:   evName,
		Source:  source,
		Verdict: string(saved.EligibilityVerdict),
	})
	writeJSON(w, status, map[string]any{
		"placement": saved,
		"updated":   updated,
	})
}

func (s *Server) handleSync(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if r.URL.Query().Get("check") == "1" {
		if err := s.repo.SyncCheck(); err != nil {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "in_sync"})
		return
	}
	if err := s.repo.SyncAllToMarkdown(); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "synced"})
}

func (s *Server) handlePlacementByID(w http.ResponseWriter, r *http.Request) {
	// Pattern: /api/placements/{id} or /api/placements/{id}/status or /api/placements/{id}/notes
	relPath := strings.TrimPrefix(r.URL.Path, "/api/placements/")
	parts := strings.Split(relPath, "/")
	if len(parts) == 0 || parts[0] == "" {
		http.NotFound(w, r)
		return
	}

	id, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		http.Error(w, "invalid placement id", http.StatusBadRequest)
		return
	}

	if len(parts) == 1 {
		// /api/placements/{id}
		switch r.Method {
		case http.MethodGet:
			p, err := s.repo.GetPlacement(id)
			if err != nil {
				http.NotFound(w, r)
				return
			}
			writeJSON(w, http.StatusOK, p)

		case http.MethodPatch, http.MethodPut:
			existing, err := s.repo.GetPlacement(id)
			if err != nil {
				http.NotFound(w, r)
				return
			}
			bodyBytes, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
			if err != nil {
				http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
				return
			}
			var rawFields map[string]json.RawMessage
			if err := json.Unmarshal(bodyBytes, &rawFields); err != nil {
				http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
				return
			}
			merged := *existing
			if err := json.Unmarshal(bodyBytes, &merged); err != nil {
				http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
				return
			}
			merged.ID = existing.ID
			merged.ReportNumber = existing.ReportNumber
			merged.CreatedAt = existing.CreatedAt
			if _, hasReverify := rawFields["needs_reverify"]; !hasReverify {
				merged.NeedsReverify = false
			}
			if merged.MaxActiveBacklogs != nil && *merged.MaxActiveBacklogs < 0 {
				merged.MaxActiveBacklogs = nil
			}
			if msg := validatePlacementPayload(&merged); msg != "" {
				http.Error(w, msg, http.StatusBadRequest)
				return
			}
			saved, err := s.repo.SaveUpdatedPlacement(id, &merged, existing.Status, "web")
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			s.telemetry.Track(telemetry.Event{
				Event:   telemetry.EventDriveUpdated,
				Source:  "web",
				Verdict: string(saved.EligibilityVerdict),
			})
			writeJSON(w, http.StatusOK, saved)

		case http.MethodDelete:
			err := s.repo.DeletePlacement(id)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			s.telemetry.Track(telemetry.Event{
				Event:  telemetry.EventDriveDeleted,
				Source: "web",
			})
			writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})

		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
		return
	}

	subResource := parts[1]
	switch subResource {
	case "status":
		if r.Method != http.MethodPatch && r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var payload struct {
			Status string `json:"status"`
			Note   string `json:"note"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			http.Error(w, "invalid request body", http.StatusBadRequest)
			return
		}
		newStatus := models.PlacementStatus(payload.Status)
		if !isValidStatus(newStatus) {
			http.Error(w, "invalid status", http.StatusBadRequest)
			return
		}
		err := s.repo.UpdateStatus(id, newStatus, payload.Note, "web")
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		s.telemetry.Track(telemetry.Event{
			Event:  telemetry.EventDriveStatusChanged,
			Status: string(newStatus),
			Source: "web",
		})
		writeJSON(w, http.StatusOK, map[string]string{"status": "updated"})

	case "notes":
		if r.Method != http.MethodPatch && r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var payload struct {
			Notes string `json:"notes"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			http.Error(w, "invalid request body", http.StatusBadRequest)
			return
		}
		err := s.repo.UpdateNotes(id, payload.Notes)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "updated"})

	case "archive":
		if r.Method != http.MethodPatch && r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var payload struct {
			Archived bool `json:"archived"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&payload); err != nil {
			http.Error(w, "invalid request body", http.StatusBadRequest)
			return
		}
		updated, err := s.repo.SetArchived(id, payload.Archived)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		s.telemetry.Track(telemetry.Event{
			Event:   telemetry.EventDriveUpdated,
			Source:  "web",
			Verdict: string(updated.EligibilityVerdict),
		})
		writeJSON(w, http.StatusOK, updated)

	case "history":
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		history, err := s.repo.GetStatusHistory(id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, history)

	case "tailor-resume":
		s.handleTailorPlacementResume(w, r, id)

	default:
		http.NotFound(w, r)
	}
}

// isLocalRequest guards mutating control endpoints. Only loopback clients are
// allowed, and browser requests with an Origin header must come from a local
// PlacementOps page so another website cannot shut down the server.
func isLocalRequest(r *http.Request) bool {
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	ip := net.ParseIP(strings.Trim(host, "[]"))
	if ip == nil || !ip.IsLoopback() {
		return false
	}
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	originHost := strings.ToLower(strings.TrimSpace(u.Hostname()))
	if originHost == "localhost" || strings.HasSuffix(originHost, ".localhost") {
		return true
	}
	originIP := net.ParseIP(originHost)
	return originIP != nil && originIP.IsLoopback()
}

func (s *Server) handleQuit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !isLocalRequest(r) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	var payload struct {
		Pause bool `json:"pause"`
	}
	if r.Body != nil {
		r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil && err != io.EOF {
			http.Error(w, "invalid JSON payload", http.StatusBadRequest)
			return
		}
	}
	s.mu.Lock()
	hook := s.quitHook
	s.mu.Unlock()
	if hook == nil {
		http.Error(w, "shutdown is not available in this mode", http.StatusServiceUnavailable)
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"ok":      true,
		"pause":   payload.Pause,
		"message": "PlacementOps is shutting down",
	})
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
	go func() {
		time.Sleep(120 * time.Millisecond)
		hook(payload.Pause)
	}()
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	metrics, err := s.repo.GetMetrics()
	dbOK := err == nil
	count := 0
	if dbOK && metrics != nil {
		count = metrics.TotalDrives
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"ok":               dbOK,
		"db_ok":            dbOK,
		"placements_count": count,
		"version":          updater.Version,
		"time":             time.Now().Format(time.RFC3339),
	})
}

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	metrics, err := s.repo.GetMetrics()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, metrics)
}

func (s *Server) handleProfile(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		s.readProfile(w)
	case http.MethodPut, http.MethodPost:
		s.writeProfile(w, r)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

// readProfile serves profile.json verbatim so the dashboard can edit every
// field, including ones the typed CandidateProfile model does not track.
func (s *Server) readProfile(w http.ResponseWriter) {
	data, err := os.ReadFile(s.profilePath)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]string{"error": "profile.json not found"})
		return
	}
	if !json.Valid(data) {
		http.Error(w, "profile.json is not valid JSON", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(data)
}

// writeProfile validates and atomically saves an edited profile. The existing
// file is copied to profile.json.bak before it is replaced.
func (s *Server) writeProfile(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "could not read request body: "+err.Error(), http.StatusBadRequest)
		return
	}
	body = bytes.TrimSpace(body)
	if len(body) == 0 {
		http.Error(w, "empty profile payload", http.StatusBadRequest)
		return
	}

	var obj map[string]json.RawMessage
	if err := json.Unmarshal(body, &obj); err != nil {
		http.Error(w, "invalid profile JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	if msg := validateProfilePayload(obj); msg != "" {
		http.Error(w, msg, http.StatusBadRequest)
		return
	}

	var pretty bytes.Buffer
	if err := json.Indent(&pretty, body, "", "  "); err != nil {
		http.Error(w, "invalid profile JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	pretty.WriteByte('\n')

	var oldProfileBytes []byte
	if existing, readErr := os.ReadFile(s.profilePath); readErr == nil {
		oldProfileBytes = existing
	}

	// Keep one generation of backups next to the live file.
	if err := writeProfileBytes(s.profilePath, pretty.Bytes()); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	if profileEligibilityChanged(oldProfileBytes, pretty.Bytes()) {
		_ = s.repo.MarkAllPlacementsNeedsReverify()
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(pretty.Bytes())
}

func profileEligibilityChanged(oldBytes, newBytes []byte) bool {
	if len(bytes.TrimSpace(oldBytes)) == 0 {
		return false
	}
	var oldP, newP models.CandidateProfile
	if err := json.Unmarshal(oldBytes, &oldP); err != nil {
		return false
	}
	if err := json.Unmarshal(newBytes, &newP); err != nil {
		return false
	}
	if oldP.Education.CGPA != newP.Education.CGPA ||
		oldP.Education.ActiveBacklogs != newP.Education.ActiveBacklogs ||
		oldP.Education.TenthPercentage != newP.Education.TenthPercentage ||
		oldP.Education.TwelfthPercentage != newP.Education.TwelfthPercentage ||
		oldP.Education.GraduationYear != newP.Education.GraduationYear ||
		!strings.EqualFold(strings.TrimSpace(oldP.Education.Degree), strings.TrimSpace(newP.Education.Degree)) ||
		!strings.EqualFold(strings.TrimSpace(oldP.Education.Branch), strings.TrimSpace(newP.Education.Branch)) ||
		!strings.EqualFold(strings.TrimSpace(oldP.Education.BranchCode), strings.TrimSpace(newP.Education.BranchCode)) {
		return true
	}
	oldSkills, _ := json.Marshal(oldP.Skills)
	newSkills, _ := json.Marshal(newP.Skills)
	return !bytes.Equal(oldSkills, newSkills)
}

func writeProfileBytes(profilePath string, pretty []byte) error {
	if existing, err := os.ReadFile(profilePath); err == nil {
		_ = os.WriteFile(profilePath+".bak", existing, 0644)
	}
	tmpPath := profilePath + ".tmp"
	if err := os.WriteFile(tmpPath, pretty, 0644); err != nil {
		return fmt.Errorf("could not write profile: %w", err)
	}
	if err := os.Rename(tmpPath, profilePath); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("could not save profile: %w", err)
	}
	return nil
}

func validateProfilePayload(obj map[string]json.RawMessage) string {
	var name string
	rawName, ok := obj["name"]
	if !ok {
		return "profile.name is required"
	}
	if err := json.Unmarshal(rawName, &name); err != nil || strings.TrimSpace(name) == "" {
		return "profile.name must be a non-empty string"
	}

	for _, key := range []string{"education", "skills"} {
		raw, ok := obj[key]
		if !ok {
			return "profile." + key + " is required"
		}
		var section map[string]json.RawMessage
		if err := json.Unmarshal(raw, &section); err != nil {
			return "profile." + key + " must be an object"
		}
	}

	var education struct {
		CGPA              float64 `json:"cgpa"`
		TenthPercentage   float64 `json:"tenth_percentage"`
		TwelfthPercentage float64 `json:"twelfth_percentage"`
		GraduationYear    int     `json:"graduation_year"`
		ActiveBacklogs    *int    `json:"active_backlogs"`
	}
	if err := json.Unmarshal(obj["education"], &education); err != nil {
		return "profile.education has invalid values: " + err.Error()
	}
	if education.CGPA < 0 || education.CGPA > 10 {
		return "profile.education.cgpa must be between 0 and 10"
	}
	if education.TenthPercentage < 0 || education.TenthPercentage > 100 {
		return "profile.education.tenth_percentage must be between 0 and 100"
	}
	if education.TwelfthPercentage < 0 || education.TwelfthPercentage > 100 {
		return "profile.education.twelfth_percentage must be between 0 and 100"
	}
	if education.GraduationYear < 1950 || education.GraduationYear > 2100 {
		return "profile.education.graduation_year must be a four-digit year"
	}
	if education.ActiveBacklogs != nil && *education.ActiveBacklogs < 0 {
		return "profile.education.active_backlogs cannot be negative"
	}
	return ""
}

func (s *Server) handleReportContent(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	relPath := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/reports/"), "/")
	id, err := strconv.ParseInt(relPath, 10, 64)
	if err != nil || id <= 0 {
		http.Error(w, "invalid report id", http.StatusBadRequest)
		return
	}

	var p *models.Placement
	if strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("by")), "report_number") {
		p, err = s.repo.GetPlacementByReportNumber(int(id))
	} else {
		p, err = s.repo.GetPlacement(id)
		if err != nil {
			// Fallback to report_number lookup if the caller passed a report number
			// whose placement id has diverged or was deleted.
			if byReport, repErr := s.repo.GetPlacementByReportNumber(int(id)); repErr == nil {
				p = byReport
				err = nil
			}
		}
	}
	if err != nil {
		http.NotFound(w, r)
		return
	}

	content := s.loadReportBytes(p)

	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	if r.URL.Query().Get("download") == "1" {
		filename := fmt.Sprintf("report-%03d.md", p.ReportNumber)
		if p.ReportPath != "" {
			filename = filepath.Base(p.ReportPath)
		}
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	}
	_, _ = w.Write(content)
}

func (s *Server) loadReportBytes(p *models.Placement) []byte {
	var content []byte
	if p.ReportPath != "" {
		rootDir := filepath.Dir(s.profilePath)
		candidates := []string{}
		if !filepath.IsAbs(p.ReportPath) {
			candidates = append(candidates, filepath.Join(rootDir, filepath.FromSlash(p.ReportPath)))
		}
		candidates = append(candidates, p.ReportPath)
		normalizedSlash := strings.ReplaceAll(strings.TrimSpace(p.ReportPath), "\\", "/")
		if base := path.Base(normalizedSlash); base != "" && base != "." && base != "/" {
			candidates = append(candidates, filepath.Join(rootDir, "reports", base))
		}
		for _, cand := range candidates {
			if data, readErr := os.ReadFile(cand); readErr == nil {
				content = data
				break
			}
		}
	}
	if content == nil {
		content = []byte(db.GenerateReportMarkdown(p))
	}
	return content
}

func (s *Server) handleUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "http method not allowed", http.StatusMethodNotAllowed)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 25<<20)

	if err := r.ParseMultipartForm(10 << 20); err != nil {
		http.Error(w, "failed to parse upload: "+err.Error(), http.StatusBadRequest)
		return
	}
	defer r.MultipartForm.RemoveAll()

	files := r.MultipartForm.File["files"]
	if len(files) == 0 {
		http.Error(w, "no files uploaded", http.StatusBadRequest)
		return
	}

	rootDir := filepath.Dir(s.profilePath)
	uploadDir := filepath.Join(rootDir, "data", "uploads")
	allowed := map[string]bool{".pdf": true, ".doc": true, ".docx": true, ".txt": true, ".md": true, ".png": true, ".jpg": true, ".jpeg": true, ".webp": true, ".csv": true}

	var uploaded []models.UploadedFile
	for _, fh := range files {
		saved, statusCode, err := saveMultipartFile(uploadDir, filepath.Join("data", "uploads"), fh, allowed)
		if err != nil {
			http.Error(w, err.Error(), statusCode)
			return
		}
		uploaded = append(uploaded, saved)
	}

	writeJSON(w, http.StatusOK, uploaded)
}

func saveMultipartFile(destDir, relDir string, fh *multipart.FileHeader, allowed map[string]bool) (models.UploadedFile, int, error) {
	if err := os.MkdirAll(destDir, 0755); err != nil {
		return models.UploadedFile{}, http.StatusInternalServerError, fmt.Errorf("failed to prepare upload directory: %w", err)
	}

	baseName := strings.TrimSpace(filepath.Base(fh.Filename))
	baseName = strings.ReplaceAll(baseName, " ", "_")
	if baseName == "" || baseName == "." || baseName == string(filepath.Separator) {
		baseName = "upload"
	}
	ext := strings.ToLower(filepath.Ext(baseName))
	if len(allowed) > 0 && ext != "" && !allowed[ext] {
		return models.UploadedFile{}, http.StatusBadRequest, fmt.Errorf("unsupported file type: %s", ext)
	}

	src, err := fh.Open()
	if err != nil {
		return models.UploadedFile{}, http.StatusInternalServerError, fmt.Errorf("failed to open uploaded file: %w", err)
	}
	defer src.Close()

	safeName := fmt.Sprintf("%d_%s", time.Now().UnixNano(), baseName)
	destPath := filepath.Join(destDir, safeName)
	for suffix := 1; ; suffix++ {
		if _, statErr := os.Stat(destPath); os.IsNotExist(statErr) {
			break
		}
		safeName = fmt.Sprintf("%d_%d_%s", time.Now().UnixNano(), suffix, baseName)
		destPath = filepath.Join(destDir, safeName)
	}

	dst, err := os.Create(destPath)
	if err != nil {
		return models.UploadedFile{}, http.StatusInternalServerError, fmt.Errorf("failed to create destination file: %w", err)
	}

	written, copyErr := io.Copy(dst, src)
	closeErr := dst.Close()
	if copyErr != nil {
		_ = os.Remove(destPath)
		return models.UploadedFile{}, http.StatusInternalServerError, fmt.Errorf("failed to save uploaded file: %w", copyErr)
	}
	if closeErr != nil {
		_ = os.Remove(destPath)
		return models.UploadedFile{}, http.StatusInternalServerError, fmt.Errorf("failed to finalize uploaded file: %w", closeErr)
	}

	return models.UploadedFile{
		Name: fh.Filename,
		Path: filepath.ToSlash(filepath.Join(relDir, safeName)),
		Size: written,
		Type: fh.Header.Get("Content-Type"),
	}, http.StatusOK, nil
}
func writeJSON(w http.ResponseWriter, status int, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func (s *Server) handleExportJSON(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	list, err := s.repo.ListPlacements("All", "")
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Disposition", "attachment; filename=placements-export.json")
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleExportCSV(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	list, err := s.repo.ListPlacements("All", "")
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	var buf bytes.Buffer
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{"report_number", "company_name", "role", "tier", "ctc", "status", "eligibility_verdict", "match_score", "deadline", "oa_date", "interview_date", "apply_url", "source", "contact_person", "contact_email", "follow_up_date", "rejection_reason", "notes"})
	for _, p := range list {
		_ = cw.Write([]string{fmt.Sprintf("%d", p.ReportNumber), p.CompanyName, p.Role, p.Tier, p.CTC, string(p.Status), string(p.EligibilityVerdict), fmt.Sprintf("%d", p.MatchScore), p.Deadline, p.OADate, p.InterviewDate, p.ApplyURL, p.Source, p.ContactPerson, p.ContactEmail, p.FollowUpDate, p.RejectionReason, p.Notes})
	}
	cw.Flush()
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", "attachment; filename=placements-export.csv")
	_, _ = w.Write(buf.Bytes())
}

func validatePlacementPayload(p *models.Placement) string {
	return validatePlacementPayloadFor(p, true)
}

func validatePlacementPayloadFor(p *models.Placement, requireIdentity bool) string {
	if requireIdentity && (strings.TrimSpace(p.CompanyName) == "" || strings.TrimSpace(p.Role) == "") {
		return "company_name and role are required"
	}
	if p.MatchScore < 0 || p.MatchScore > 100 {
		return "match_score must be between 0 and 100"
	}
	if p.MinCGPA < 0 || p.MinCGPA > 10 {
		return "min_cgpa must be between 0 and 10"
	}
	if p.MinTenthPercentage < 0 || p.MinTenthPercentage > 100 || p.MinTwelfthPercentage < 0 || p.MinTwelfthPercentage > 100 {
		return "percentage cutoffs must be between 0 and 100"
	}
	if p.MaxActiveBacklogs != nil && *p.MaxActiveBacklogs < 0 {
		return "max_active_backlogs cannot be negative"
	}
	if p.Status != "" && !isValidStatus(p.Status) {
		return "invalid status"
	}
	if p.EligibilityVerdict != "" && !isValidVerdict(p.EligibilityVerdict) {
		return "invalid eligibility_verdict"
	}
	return ""
}

func isValidStatus(s models.PlacementStatus) bool {
	for _, v := range models.ValidStatuses {
		if v == s {
			return true
		}
	}
	return false
}

func isValidVerdict(v models.EligibilityVerdict) bool {
	switch v {
	case models.VerdictEligible, models.VerdictBorderline, models.VerdictIneligible:
		return true
	default:
		return false
	}
}

func (s *Server) handleAgentCancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		ConversationID string `json:"conversation_id"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	id := strings.TrimSpace(body.ConversationID)
	s.mu.Lock()
	cancel := s.agentCancels[id]
	s.mu.Unlock()
	if cancel != nil {
		cancel()
		writeJSON(w, http.StatusOK, map[string]string{"status": "cancelling"})
		return
	}
	http.Error(w, "no active run for conversation", http.StatusNotFound)
}
