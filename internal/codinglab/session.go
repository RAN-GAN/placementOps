package codinglab

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"context"

	"placement-tracker/internal/codinglab/parsers"
	"placement-tracker/internal/db"
)

// SessionState represents the Coding Lab session lifecycle state machine.
type SessionState string

const (
	StateCreated   SessionState = "CREATED"
	StatePreflight SessionState = "PREFLIGHT"
	StateReady     SessionState = "READY"
	StateRunning   SessionState = "RUNNING"
	StateSubmitted SessionState = "SUBMITTED"
	StateExpired   SessionState = "EXPIRED"
	StateCompleted SessionState = "COMPLETED"
)

var allowedTransitions = map[SessionState]map[SessionState]bool{
	StateCreated:   {StatePreflight: true, StateCompleted: true},
	StatePreflight: {StateReady: true, StateCreated: true, StateCompleted: true},
	StateReady:     {StateRunning: true, StateCompleted: true},
	StateRunning:   {StateSubmitted: true, StateExpired: true, StateCompleted: true},
	StateSubmitted: {StateCompleted: true},
	StateExpired:   {StateSubmitted: true, StateCompleted: true},
	StateCompleted: {},
}

// ValidateTransition checks whether transitioning from -> to is permitted.
func ValidateTransition(from, to SessionState) error {
	if from == to {
		return nil
	}
	if nexts, ok := allowedTransitions[from]; ok && nexts[to] {
		return nil
	}
	return fmt.Errorf("invalid session state transition: %s -> %s", from, to)
}

var (
	ErrSessionNotFound = errors.New("coding lab session not found")
	ErrInvalidToken    = errors.New("invalid coding lab session token")
)

const (
	// MaxContainerLifetime is the hard cap for any Coding Lab Docker stack (1h 10m).
	MaxContainerLifetime = 70 * time.Minute
	// AbandonGracePeriod stops a running container if the user disconnects and doesn't return.
	AbandonGracePeriod = 3 * time.Minute
	reaperInterval     = 60 * time.Second
)

// Session holds persisted and runtime metadata for a Coding Lab session.
type Session struct {
	ID               string              `json:"id"`
	ShortID          string              `json:"short_id"`
	ChallengeID      string              `json:"challenge_id"`
	ChallengeTitle   string              `json:"challenge_title"`
	ChallengeVersion string              `json:"challenge_version"`
	Language         string              `json:"language"`
	Difficulty       string              `json:"difficulty"`
	Brief            string              `json:"brief,omitempty"`
	State            SessionState        `json:"state"`
	BaseSHA          string              `json:"base_sha,omitempty"`
	Token            string              `json:"token,omitempty"`
	DurationMinutes  int                 `json:"duration_minutes"`
	StartedAt        *time.Time          `json:"started_at,omitempty"`
	ExpiresAt        *time.Time          `json:"expires_at,omitempty"`
	SubmittedAt      *time.Time          `json:"submitted_at,omitempty"`
	Endpoints        map[string]Endpoint `json:"endpoints,omitempty"`
	PreviewURLs      map[string]string   `json:"preview_urls,omitempty"`
	PassedTests      int                 `json:"passed_tests"`
	FailedTests      int                 `json:"failed_tests"`
	TotalTests       int                 `json:"total_tests"`
	TestAttempts     int                 `json:"test_attempts"`
	ReportPath       string              `json:"report_path,omitempty"`
	PatchPath        string              `json:"patch_path,omitempty"`
	EvalStatus       string              `json:"eval_status,omitempty"`
	EvalScore        int                 `json:"eval_score,omitempty"`
	EvalVerdict      string              `json:"eval_verdict,omitempty"`
	LastError        string              `json:"last_error,omitempty"`
	CreatedAt        time.Time           `json:"created_at"`
	UpdatedAt        time.Time           `json:"updated_at"`

	// Runtime-only handles (not serialized to session.json).
	dir              string         `json:"-"`
	manifest         *Manifest      `json:"-"`
	env              *RunningEnv    `json:"-"`
	wfs              *WorkspaceFS   `json:"-"`
	watcher          *Watcher       `json:"-"`
	attempts         []*TestAttempt `json:"-"`
	assistantConvID  string         `json:"-"`
	activeClients    int            `json:"-"`
	lastClientLeftAt time.Time      `json:"-"`
	submitting       bool           `json:"-"`
	mu               sync.Mutex     `json:"-"`
}

// SessionDetails bundles a finished session's persisted artifacts for history & report views.
type SessionDetails struct {
	Session           Session            `json:"session"`
	Report            string             `json:"report"`
	Patch             string             `json:"patch"`
	Attempts          []*TestAttempt     `json:"attempts"`
	AssistantMessages []AssistantMessage `json:"assistant_messages"`
	Evaluation        *CodingEvaluation  `json:"evaluation,omitempty"`
}

// PublicCopy returns a JSON-safe snapshot omitting the secret session token.
func (s *Session) PublicCopy() Session {
	s.mu.Lock()
	defer s.mu.Unlock()
	cp := *s
	cp.Token = ""
	if cp.Brief == "" && s.manifest != nil {
		cp.Brief = s.manifest.Brief
		if cp.Brief == "" {
			cp.Brief = s.manifest.Description
		}
	}
	if s.Endpoints != nil {
		cp.Endpoints = make(map[string]Endpoint, len(s.Endpoints))
		for k, v := range s.Endpoints {
			cp.Endpoints[k] = v
		}
	}
	if s.PreviewURLs != nil {
		cp.PreviewURLs = make(map[string]string, len(s.PreviewURLs))
		for k, v := range s.PreviewURLs {
			cp.PreviewURLs[k] = v
		}
	}
	return cp
}

// EventLogEntry is a single JSONL line appended to events.jsonl.
type EventLogEntry struct {
	Timestamp time.Time      `json:"ts"`
	Type      string         `json:"type"`
	Data      map[string]any `json:"data,omitempty"`
}

func (s *Session) appendEvent(evType string, data map[string]any) {
	if s.dir == "" {
		return
	}
	entry := EventLogEntry{
		Timestamp: time.Now().UTC(),
		Type:      evType,
		Data:      data,
	}
	line, err := json.Marshal(entry)
	if err != nil {
		return
	}
	f, err := os.OpenFile(filepath.Join(s.dir, "events.jsonl"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.Write(append(line, '\n'))
}

func (s *Session) saveJSON() error {
	if s.dir == "" {
		return nil
	}
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	tmp := filepath.Join(s.dir, "session.json.tmp")
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(s.dir, "session.json"))
}

func (s *Session) setState(next SessionState) error {
	if err := ValidateTransition(s.State, next); err != nil {
		return err
	}
	s.State = next
	s.UpdatedAt = time.Now().UTC()
	return nil
}

// Manager coordinates Coding Lab sessions, registry lookup, Docker lifecycle, and preview routing.
type Manager struct {
	dataDir     string
	sessionsDir string
	serverPort  int
	repo        *db.Repository
	registry    *Registry
	docker      *DockerClient

	mu              sync.RWMutex
	syncMu          sync.Mutex
	syncLoopStarted bool
	sessions        map[string]*Session
	stopCh          chan struct{}
	stopOnce        sync.Once
}

// ManagerConfig configures a Coding Lab Manager.
type ManagerConfig struct {
	DataDir       string
	ServerPort    int
	Repo          *db.Repository
	ChallengeDirs []string
}

// NewManager creates a new Coding Lab Manager and loads persisted session metadata from disk.
func NewManager(cfg ManagerConfig) *Manager {
	dirs := cfg.ChallengeDirs
	if len(dirs) == 0 {
		dirs = DefaultChallengeDirs(cfg.DataDir)
	}
	sDir := filepath.Join(cfg.DataDir, "codinglab", "sessions")
	_ = os.MkdirAll(sDir, 0o755)
	port := cfg.ServerPort
	if port <= 0 {
		port = 8080
	}
	m := &Manager{
		dataDir:     cfg.DataDir,
		sessionsDir: sDir,
		serverPort:  port,
		repo:        cfg.Repo,
		registry:    NewRegistry(dirs...),
		docker:      NewDockerClient(),
		sessions:    make(map[string]*Session),
		stopCh:      make(chan struct{}),
	}
	m.loadSessionsFromDisk()
	go m.reaperLoop()
	return m
}

func (m *Manager) reaperLoop() {
	ticker := time.NewTicker(reaperInterval)
	defer ticker.Stop()
	for {
		select {
		case <-m.stopCh:
			return
		case <-ticker.C:
			m.reapExpiredOrAbandoned(time.Now().UTC())
		}
	}
}

func (m *Manager) reapExpiredOrAbandoned(now time.Time) {
	m.mu.RLock()
	var list []*Session
	for _, s := range m.sessions {
		list = append(list, s)
	}
	m.mu.RUnlock()

	for _, s := range list {
		var reason string
		s.mu.Lock()
		isActive := s.State == StateRunning || s.State == StateReady || s.State == StatePreflight
		if isActive {
			// Hard cap: no container may run longer than MaxContainerLifetime (1h 10m).
			anchor := s.CreatedAt
			if s.StartedAt != nil {
				anchor = *s.StartedAt
			}
			if !anchor.IsZero() && now.Sub(anchor) >= MaxContainerLifetime {
				reason = "max_lifetime_exceeded"
			} else if s.State == StateRunning && s.activeClients == 0 && !s.lastClientLeftAt.IsZero() && now.Sub(s.lastClientLeftAt) >= AbandonGracePeriod {
				reason = "client_disconnected"
			}
		}
		s.mu.Unlock()

		if reason == "" {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		s.mu.Lock()
		if s.watcher != nil {
			_ = s.watcher.Close()
			s.watcher = nil
		}
		env := s.env
		s.env = nil
		if reason == "max_lifetime_exceeded" && s.State == StateRunning {
			_ = s.setState(StateExpired)
		}
		_ = s.setState(StateCompleted)
		_ = s.saveJSON()
		s.appendEvent("session_auto_stopped", map[string]any{"reason": reason})
		m.syncSessionDB(s)
		s.mu.Unlock()
		if env != nil {
			_ = m.docker.Stop(ctx, env.Project, env.ComposeFiles)
		}
		cleanupSessionArtifacts(s)
		cancel()
	}
}

// ClientConnected marks one active browser IDE tab attached to this session.
func (s *Session) ClientConnected() {
	s.mu.Lock()
	s.activeClients++
	s.lastClientLeftAt = time.Time{}
	s.mu.Unlock()
}

// ClientDisconnected releases one browser tab; starts the abandon grace clock when count hits 0.
func (s *Session) ClientDisconnected() {
	s.mu.Lock()
	if s.activeClients > 0 {
		s.activeClients--
	}
	if s.activeClients == 0 {
		s.lastClientLeftAt = time.Now().UTC()
	}
	s.mu.Unlock()
}

// Registry returns the challenge registry.
func (m *Manager) Registry() *Registry {
	return m.registry
}

// SyncChallenges downloads and verifies the latest challenge bundle into <dataDir>/challenges.
func (m *Manager) SyncChallenges(ctx context.Context, force bool) (*SyncResult, error) {
	m.syncMu.Lock()
	defer m.syncMu.Unlock()
	return SyncChallenges(ctx, SyncConfig{
		DataDir: m.dataDir,
		Force:   force,
	})
}

// DefaultChallengeSyncInterval controls how often running servers re-check for
// remote Coding Lab challenge updates.
const DefaultChallengeSyncInterval = 6 * time.Hour

// SyncChallengesAsync checks for remote challenge updates on startup and
// periodically in the background while preserving user-added challenges.
func (m *Manager) SyncChallengesAsync() {
	m.mu.Lock()
	if m.syncLoopStarted {
		m.mu.Unlock()
		return
	}
	m.syncLoopStarted = true
	m.mu.Unlock()

	runOnce := func() {
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		res, err := m.SyncChallenges(ctx, false)
		if err != nil {
			log.Printf("[codinglab] challenge auto-sync failed: %v", err)
			return
		}
		if res.Updated {
			log.Printf("[codinglab] challenge auto-sync updated %d added, %d refreshed, %d local kept (total %d)", res.Added, res.Replaced, res.Skipped, res.Count)
		}
	}

	go func() {
		runOnce()
		ticker := time.NewTicker(DefaultChallengeSyncInterval)
		defer ticker.Stop()
		for {
			select {
			case <-m.stopCh:
				return
			case <-ticker.C:
				runOnce()
			}
		}
	}()
}

// Docker returns the Docker client wrapper.
func (m *Manager) Docker() *DockerClient {
	return m.docker
}

// CheckStatus returns Docker runtime availability and active session count.
func (m *Manager) CheckStatus(ctx context.Context) map[string]any {
	av := CheckDocker(ctx)
	m.mu.RLock()
	active := 0
	for _, s := range m.sessions {
		s.mu.Lock()
		if s.State == StateRunning || s.State == StateReady || s.State == StatePreflight {
			active++
		}
		s.mu.Unlock()
	}
	m.mu.RUnlock()
	return map[string]any{
		"docker":          av,
		"active_sessions": active,
	}
}

// SweepOrphansAsync asynchronously removes orphaned PlacementOps Docker resources.
func (m *Manager) SweepOrphansAsync() {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		_ = m.docker.SweepOrphans(ctx, m.activeSessionIDs())
	}()
}

// Close stops the reaper, watchers, and cleans up all containers before exiting.
func (m *Manager) Close() {
	m.stopOnce.Do(func() {
		if m.stopCh != nil {
			close(m.stopCh)
		}
	})
	m.mu.Lock()
	var list []*Session
	for _, s := range m.sessions {
		list = append(list, s)
	}
	m.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	for _, s := range list {
		s.mu.Lock()
		if s.watcher != nil {
			_ = s.watcher.Close()
			s.watcher = nil
		}
		env := s.env
		s.env = nil
		s.mu.Unlock()
		if env != nil {
			_ = m.docker.Stop(ctx, env.Project, env.ComposeFiles)
		}
	}
	_ = m.docker.SweepOrphans(ctx, map[string]bool{})
}

func (m *Manager) activeSessionIDs() map[string]bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	ids := make(map[string]bool)
	for id, s := range m.sessions {
		s.mu.Lock()
		if s.env != nil && (s.State == StateRunning || s.State == StateReady || s.State == StatePreflight) {
			ids[id] = true
		}
		s.mu.Unlock()
	}
	return ids
}

// ResolvePreview implements PreviewResolver for *.localhost reverse proxying.
func (m *Manager) ResolvePreview(service, shortSession string) (int, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	for _, s := range m.sessions {
		s.mu.Lock()
		match := strings.EqualFold(s.ShortID, shortSession) && s.State == StateRunning
		if match && s.Endpoints != nil {
			ep, ok := s.Endpoints[service]
			s.mu.Unlock()
			if ok && ep.ExposePreview && ep.Port > 0 {
				return ep.Port, true
			}
			return 0, false
		}
		s.mu.Unlock()
	}
	return 0, false
}

// CreateSession creates a new session folder, generates a 32-byte hex token, and persists metadata.
func (m *Manager) CreateSession(challengeID, version string) (*Session, error) {
	manifest, err := m.registry.Get(challengeID, version)
	if err != nil {
		return nil, err
	}
	id, shortID, err := newSessionID()
	if err != nil {
		return nil, err
	}
	token, err := newSessionToken()
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	dir := filepath.Join(m.sessionsDir, id)
	if err := os.MkdirAll(filepath.Join(dir, "repository"), 0o755); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Join(dir, "test-results"), 0o755); err != nil {
		return nil, err
	}

	wfs, err := NewWorkspaceFS(filepath.Join(dir, "repository"), manifest.HideInExplorer, manifest.IgnorePaths)
	if err != nil {
		return nil, err
	}

	sess := &Session{
		ID:               id,
		ShortID:          shortID,
		ChallengeID:      manifest.ID,
		ChallengeTitle:   manifest.Title,
		ChallengeVersion: manifest.Version,
		Language:         manifest.Language,
		Difficulty:       manifest.Difficulty,
		Brief:            manifest.Brief,
		State:            StateCreated,
		Token:            token,
		DurationMinutes:  manifest.DurationMinutes,
		Endpoints:        map[string]Endpoint{},
		PreviewURLs:      map[string]string{},
		CreatedAt:        now,
		UpdatedAt:        now,
		dir:              dir,
		manifest:         manifest,
		wfs:              wfs,
	}
	if err := sess.saveJSON(); err != nil {
		return nil, err
	}
	sess.appendEvent("session_created", map[string]any{
		"challenge_id": manifest.ID,
		"version":      manifest.Version,
	})
	m.syncSessionDB(sess)

	m.mu.Lock()
	m.sessions[id] = sess
	m.mu.Unlock()
	return sess, nil
}

// ListSessions returns metadata snapshots of all known sessions, newest first.
func (m *Manager) ListSessions() []Session {
	m.mu.RLock()
	out := make([]Session, 0, len(m.sessions))
	for _, s := range m.sessions {
		out = append(out, s.PublicCopy())
	}
	m.mu.RUnlock()
	// Simple insertion sort by CreatedAt descending.
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j].CreatedAt.After(out[j-1].CreatedAt); j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	return out
}

// GetSession retrieves a session by ID.
func (m *Manager) GetSession(id string) (*Session, error) {
	m.mu.RLock()
	s, ok := m.sessions[id]
	m.mu.RUnlock()
	if !ok {
		return nil, ErrSessionNotFound
	}
	return s, nil
}

// AuthenticateSession returns the session if id exists and token matches in constant time.
func (m *Manager) AuthenticateSession(id, token string) (*Session, error) {
	s, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	expected := s.Token
	s.mu.Unlock()
	if expected == "" || subtle.ConstantTimeCompare([]byte(expected), []byte(strings.TrimSpace(token))) != 1 {
		return nil, ErrInvalidToken
	}
	return s, nil
}

// StartSession runs Docker preflight, builds & extracts workspace, commits git baseline,
// starts the isolated Compose stack, starts the fsnotify watcher, and enters RUNNING.
func (m *Manager) StartSession(ctx context.Context, id string) (*Session, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	sess.mu.Lock()
	defer sess.mu.Unlock()

	if sess.State == StateRunning && sess.env != nil {
		return sess, nil
	}
	if sess.manifest == nil {
		manifest, err := m.registry.Get(sess.ChallengeID, sess.ChallengeVersion)
		if err != nil {
			return nil, err
		}
		sess.manifest = manifest
	}

	if err := sess.setState(StatePreflight); err != nil {
		return nil, err
	}
	sess.LastError = ""
	_ = sess.saveJSON()
	m.syncSessionDB(sess)

	av := CheckDocker(ctx)
	if !av.Available && av.Reason == "daemon_stopped" && av.CanAutoFix {
		// Auto-launch Docker Desktop on macOS/Windows (or start Docker service on Linux).
		res := SetupDocker(ctx)
		av = res.Availability
	}
	if !av.Available {
		sess.LastError = av.Headline
		if sess.LastError == "" {
			sess.LastError = av.Error
		}
		_ = sess.setState(StateCreated)
		_ = sess.saveJSON()
		sess.appendEvent("preflight_failed", map[string]any{"reason": av.Reason, "error": av.Error})
		m.syncSessionDB(sess)
		return nil, fmt.Errorf("docker preflight failed: %s", sess.LastError)
	}
	m.docker = &DockerClient{Binary: av.Binary, ComposeCmd: av.ComposeCmd}
	sess.appendEvent("preflight_ok", map[string]any{"binary": av.Binary, "version": av.Version})

	repoDir := filepath.Join(sess.dir, "repository")
	baseCompose := filepath.Join(sess.manifest.Dir, sess.manifest.ComposeFile)
	project := ProjectName(sess.ID)

	if sess.BaseSHA == "" {
		img, mode, err := m.docker.ExtractWorkspaceWithMode(ctx, []string{baseCompose}, project, sess.manifest.WorkspaceService, sess.manifest.WorkspaceMount, repoDir)
		if err != nil {
			sess.LastError = err.Error()
			_ = sess.setState(StateCreated)
			_ = sess.saveJSON()
			sess.appendEvent("preflight_failed", map[string]any{"error": err.Error(), "image": img, "image_mode": mode})
			m.syncSessionDB(sess)
			return nil, err
		}
		sess.appendEvent("image_ready", map[string]any{"image": img, "mode": mode})
		sha, err := InitBaseline(repoDir)
		if err != nil {
			sess.LastError = err.Error()
			_ = sess.setState(StateCreated)
			_ = sess.saveJSON()
			m.syncSessionDB(sess)
			return nil, err
		}
		sess.BaseSHA = sha
	}

	if err := sess.setState(StateReady); err != nil {
		return nil, err
	}
	_ = sess.saveJSON()
	m.syncSessionDB(sess)

	env, err := m.docker.Start(ctx, sess.ID, sess.dir, repoDir, *sess.manifest)
	if err != nil {
		sess.LastError = err.Error()
		_ = sess.setState(StateCompleted)
		_ = sess.saveJSON()
		m.syncSessionDB(sess)
		return nil, err
	}

	wfs, err := NewWorkspaceFS(repoDir, sess.manifest.HideInExplorer, sess.manifest.IgnorePaths)
	if err != nil {
		return nil, err
	}
	if sess.watcher != nil {
		_ = sess.watcher.Close()
	}
	watcher, _ := NewWatcher(wfs, 150*time.Millisecond)

	now := time.Now().UTC()
	exp := now.Add(time.Duration(sess.DurationMinutes) * time.Minute)
	if sess.StartedAt == nil {
		sess.StartedAt = &now
		sess.ExpiresAt = &exp
	}
	sess.env = env
	sess.wfs = wfs
	sess.watcher = watcher
	sess.Endpoints = env.Endpoints
	sess.PreviewURLs = make(map[string]string)
	for name, ep := range env.Endpoints {
		if ep.ExposePreview {
			previewPath := "/"
			if ep.HealthURL != "" {
				if hu, err := url.Parse(ep.HealthURL); err == nil && hu.Path != "" {
					previewPath = hu.Path
					if hu.RawQuery != "" {
						previewPath += "?" + hu.RawQuery
					}
				}
			}
			if m.serverPort == 80 {
				sess.PreviewURLs[name] = fmt.Sprintf("http://%s-%s.localhost%s", name, sess.ShortID, previewPath)
			} else {
				sess.PreviewURLs[name] = fmt.Sprintf("http://%s-%s.localhost:%d%s", name, sess.ShortID, m.serverPort, previewPath)
			}
		}
	}
	if err := sess.setState(StateRunning); err != nil {
		return nil, err
	}
	_ = sess.saveJSON()
	sess.appendEvent("session_started", map[string]any{
		"project":      env.Project,
		"preview_urls": sess.PreviewURLs,
	})
	m.syncSessionDB(sess)
	return sess, nil
}

// StopSession tears down the session's Docker Compose stack and stops its watcher.
func (m *Manager) StopSession(ctx context.Context, id string) (*Session, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	sess.mu.Lock()
	defer sess.mu.Unlock()

	if sess.watcher != nil {
		_ = sess.watcher.Close()
		sess.watcher = nil
	}
	if sess.env != nil {
		_ = m.docker.Stop(ctx, sess.env.Project, sess.env.ComposeFiles)
		sess.env = nil
	}
	if sess.State != StateSubmitted && sess.State != StateCompleted {
		_ = sess.setState(StateCompleted)
	}
	_ = sess.saveJSON()
	sess.appendEvent("session_stopped", nil)
	m.syncSessionDB(sess)
	cleanupSessionArtifacts(sess)
	return sess, nil
}

// Workspace returns the WorkspaceFS for a session.
func (s *Session) Workspace() (*WorkspaceFS, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.wfs == nil {
		if s.manifest == nil {
			return nil, fmt.Errorf("session workspace unavailable")
		}
		wfs, err := NewWorkspaceFS(filepath.Join(s.dir, "repository"), s.manifest.HideInExplorer, s.manifest.IgnorePaths)
		if err != nil {
			return nil, err
		}
		s.wfs = wfs
	}
	return s.wfs, nil
}

// LogFileSaved records a file_saved event in events.jsonl.
func (s *Session) LogFileSaved(relPath string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.appendEvent("file_saved", map[string]any{"path": relPath})
}

// LogTerminalOpened records a terminal_opened event in events.jsonl.
func (s *Session) LogTerminalOpened() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.appendEvent("terminal_opened", nil)
}

// SubscribeChanges subscribes to debounced fsnotify events for the session workspace.
func (s *Session) SubscribeChanges() (<-chan []string, func()) {
	s.mu.Lock()
	w := s.watcher
	s.mu.Unlock()
	if w == nil {
		ch := make(chan []string)
		close(ch)
		return ch, func() {}
	}
	return w.Subscribe()
}

// ResetFile restores relPath in the session workspace to its baseline commit contents
// using an in-place write so container file watchers keep tracking the inode.
func (s *Session) ResetFile(relPath string) (string, error) {
	wfs, err := s.Workspace()
	if err != nil {
		return "", err
	}
	_, cleanRel, err := wfs.safePath(relPath)
	if err != nil {
		return "", err
	}

	s.mu.Lock()
	baseSHA := s.BaseSHA
	repoDir := filepath.Join(s.dir, "repository")
	s.mu.Unlock()

	if strings.TrimSpace(baseSHA) == "" {
		return "", fmt.Errorf("session has no baseline snapshot")
	}
	content, err := ReadBaselineFile(repoDir, baseSHA, cleanRel)
	if err != nil {
		return "", fmt.Errorf("file does not exist in the original challenge baseline: %w", err)
	}
	if err := wfs.Write(cleanRel, content); err != nil {
		return "", err
	}

	s.mu.Lock()
	s.appendEvent("file_reset", map[string]any{"path": cleanRel})
	s.mu.Unlock()
	return content, nil
}

// OpenTerminal starts an interactive PTY shell inside the running service container.
// When service is the workspace service, leave user empty so Docker uses the image's
// configured non-root USER (e.g. `node` for Node images, `dev` for Spring Boot images).
func (m *Manager) OpenTerminal(ctx context.Context, id, service string, cols, rows uint16) (PTYProcess, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	sess.mu.Lock()
	env := sess.env
	manifest := sess.manifest
	sess.mu.Unlock()
	if env == nil || manifest == nil {
		return nil, fmt.Errorf("session container is not running")
	}
	service = strings.TrimSpace(service)
	if service == "" {
		service = manifest.WorkspaceService
	}
	if _, ok := manifest.Services[service]; !ok {
		return nil, fmt.Errorf("unknown service %q", service)
	}
	sess.LogTerminalOpened()
	return m.docker.StartPTY(ctx, env.Project, env.ComposeFiles, service, "", "sh", cols, rows)
}

// OpenLogs streams stdout/stderr logs of a service in the running session stack.
func (m *Manager) OpenLogs(ctx context.Context, id, service string, tail int) (io.ReadCloser, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	sess.mu.Lock()
	env := sess.env
	manifest := sess.manifest
	sess.mu.Unlock()
	if env == nil || manifest == nil {
		return nil, fmt.Errorf("session container is not running")
	}
	service = strings.TrimSpace(service)
	if service == "" {
		service = manifest.WorkspaceService
	}
	if _, ok := manifest.Services[service]; !ok {
		return nil, fmt.Errorf("unknown service %q", service)
	}
	return m.docker.StreamLogs(ctx, env.Project, env.ComposeFiles, service, tail)
}

// ExtendSession adds extra time to a running session's expiry deadline (capped at MaxContainerLifetime).
func (m *Manager) ExtendSession(id string, minutes int) (*Session, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	if minutes < 1 {
		minutes = 5
	}
	if minutes > 30 {
		minutes = 30
	}
	sess.mu.Lock()
	defer sess.mu.Unlock()
	if sess.State != StateRunning {
		return nil, fmt.Errorf("cannot extend session in state %s", sess.State)
	}
	now := time.Now().UTC()
	base := now
	if sess.ExpiresAt != nil && sess.ExpiresAt.After(base) {
		base = *sess.ExpiresAt
	}
	nextExp := base.Add(time.Duration(minutes) * time.Minute)
	anchor := sess.CreatedAt
	if sess.StartedAt != nil {
		anchor = *sess.StartedAt
	}
	if !anchor.IsZero() {
		hardCap := anchor.Add(MaxContainerLifetime)
		if nextExp.After(hardCap) {
			nextExp = hardCap
		}
	}
	if sess.ExpiresAt != nil && !nextExp.After(*sess.ExpiresAt) {
		return nil, fmt.Errorf("maximum container lifetime (%dm) already reached", int(MaxContainerLifetime.Minutes()))
	}
	sess.ExpiresAt = &nextExp
	if !anchor.IsZero() {
		sess.DurationMinutes = int(nextExp.Sub(anchor).Round(time.Minute).Minutes())
	} else {
		sess.DurationMinutes += minutes
	}
	sess.UpdatedAt = now
	_ = sess.saveJSON()
	sess.appendEvent("session_extended", map[string]any{
		"added_minutes": minutes,
		"expires_at":    nextExp,
	})
	m.syncSessionDB(sess)
	return sess, nil
}

// RestartService restarts a running service (defaults to the workspace service),
// re-resolves mapped preview ports (Docker reassigns ephemeral host ports on restart),
// and waits briefly until exposed preview ports accept TCP connections.
func (m *Manager) RestartService(ctx context.Context, id, service string) (*Session, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	sess.mu.Lock()
	env := sess.env
	manifest := sess.manifest
	sess.mu.Unlock()
	if env == nil || manifest == nil {
		return nil, fmt.Errorf("session container is not running")
	}
	service = strings.TrimSpace(service)
	if service == "" {
		service = manifest.WorkspaceService
	}
	if _, ok := manifest.Services[service]; !ok {
		return nil, fmt.Errorf("unknown service %q", service)
	}
	if err := m.docker.RestartService(ctx, env.Project, env.ComposeFiles, service); err != nil {
		return nil, err
	}

	// Re-resolve ephemeral host ports for all exposed preview services after restart.
	updatedPorts := make(map[string]int)
	for name, svc := range manifest.Services {
		if !svc.ExposePreview || svc.ContainerPort <= 0 {
			continue
		}
		port, err := m.docker.ResolvePort(ctx, env.Project, env.ComposeFiles, name, svc.ContainerPort)
		if err != nil {
			return nil, err
		}
		updatedPorts[name] = port
	}

	sess.mu.Lock()
	if sess.Endpoints == nil {
		sess.Endpoints = map[string]Endpoint{}
	}
	if sess.env != nil && sess.env.Endpoints == nil {
		sess.env.Endpoints = map[string]Endpoint{}
	}
	for name, port := range updatedPorts {
		ep := sess.Endpoints[name]
		ep.Host = "127.0.0.1"
		ep.Port = port
		ep.ContainerPort = manifest.Services[name].ContainerPort
		ep.HealthURL = manifest.Services[name].HealthURL
		ep.ExposePreview = true
		sess.Endpoints[name] = ep
		if sess.env != nil {
			sess.env.Endpoints[name] = ep
		}
	}
	sess.UpdatedAt = time.Now().UTC()
	_ = sess.saveJSON()
	sess.appendEvent("service_restarted", map[string]any{
		"service": service,
		"ports":   updatedPorts,
	})
	m.syncSessionDB(sess)
	sess.mu.Unlock()

	for _, port := range updatedPorts {
		_ = WaitForPort(ctx, port, 30*time.Second)
	}
	return sess, nil
}

// RunSessionTests runs the challenge test command as the locked test runner user, records DB + JSONL, and returns the attempt.
func (m *Manager) RunSessionTests(ctx context.Context, id string) (*TestAttempt, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	sess.mu.Lock()
	env := sess.env
	manifest := sess.manifest
	dir := sess.dir
	attemptNum := sess.TestAttempts + 1
	var prevResult *parsers.TestResult
	if len(sess.attempts) > 0 {
		prevResult = sess.attempts[len(sess.attempts)-1].Result
	}
	sess.mu.Unlock()

	if env == nil || manifest == nil {
		return nil, fmt.Errorf("session container is not running")
	}

	attempt, err := RunTests(ctx, m.docker, dir, env, manifest, attemptNum, prevResult)
	if err != nil {
		return nil, err
	}

	sess.mu.Lock()
	sess.attempts = append(sess.attempts, attempt)
	sess.TestAttempts = attempt.Attempt
	sess.PassedTests = attempt.Passed
	sess.FailedTests = attempt.Failed
	sess.TotalTests = attempt.Total
	sess.UpdatedAt = time.Now().UTC()
	_ = sess.saveJSON()
	sess.appendEvent("test_run", map[string]any{
		"attempt":     attempt.Attempt,
		"passed":      attempt.Passed,
		"failed":      attempt.Failed,
		"skipped":     attempt.Skipped,
		"total":       attempt.Total,
		"duration_ms": attempt.DurationMS,
		"regressions": attempt.Regressions,
		"error":       attempt.Error,
	})
	m.syncSessionDB(sess)
	sess.mu.Unlock()

	if m.repo != nil {
		_ = m.repo.InsertCodingTestRun(&db.CodingTestRunRecord{
			SessionID:   sess.ID,
			Attempt:     attempt.Attempt,
			Passed:      attempt.Passed,
			Failed:      attempt.Failed,
			Skipped:     attempt.Skipped,
			DurationMS:  attempt.DurationMS,
			Regressions: attempt.Regressions,
			RawPath:     attempt.RawPath,
		})
	}
	return attempt, nil
}

// ListSessionTests returns recorded test attempts for a session.
// Falls back to scanning test-results/attempt-*.json on disk when SQLite has no rows.
func (m *Manager) ListSessionTests(id string) ([]*TestAttempt, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	sess.mu.Lock()
	dir := sess.dir
	if len(sess.attempts) > 0 {
		out := make([]*TestAttempt, len(sess.attempts))
		copy(out, sess.attempts)
		sess.mu.Unlock()
		return out, nil
	}
	sess.mu.Unlock()

	if m.repo != nil {
		rows, err := m.repo.ListCodingTestRuns(id)
		if err == nil && len(rows) > 0 {
			out := make([]*TestAttempt, 0, len(rows))
			for _, r := range rows {
				ta := &TestAttempt{
					Attempt:     r.Attempt,
					Passed:      r.Passed,
					Failed:      r.Failed,
					Skipped:     r.Skipped,
					Total:       r.Passed + r.Failed + r.Skipped,
					DurationMS:  r.DurationMS,
					Regressions: r.Regressions,
					RawPath:     r.RawPath,
					CreatedAt:   r.CreatedAt,
				}
				if r.RawPath != "" {
					if raw, err := os.ReadFile(r.RawPath); err == nil {
						if parsed, err := parseRawReport(r.RawPath, raw); err == nil {
							ta.Result = parsed
							ta.Success = parsed.Success
						} else if ta.Total == 0 {
							ta.Error = err.Error()
						}
					}
				}
				out = append(out, ta)
			}
			return out, nil
		}
	}

	return loadAttemptsFromDisk(dir), nil
}

func parseRawReport(rawPath string, raw []byte) (*parsers.TestResult, error) {
	if strings.HasSuffix(strings.ToLower(rawPath), ".xml") {
		return parsers.ParseJUnitXML(raw)
	}
	return parsers.ParseJestJSON(raw)
}

func loadAttemptsFromDisk(sessionDir string) []*TestAttempt {
	if sessionDir == "" {
		return []*TestAttempt{}
	}
	resultsDir := filepath.Join(sessionDir, "test-results")
	entries, err := os.ReadDir(resultsDir)
	if err != nil {
		return []*TestAttempt{}
	}
	var out []*TestAttempt
	var prev *parsers.TestResult
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasPrefix(name, "attempt-") || (!strings.HasSuffix(name, ".json") && !strings.HasSuffix(name, ".xml")) {
			continue
		}
		ext := filepath.Ext(name)
		var attemptNum int
		if _, err := fmt.Sscanf(name, "attempt-%d"+ext, &attemptNum); err != nil || attemptNum <= 0 {
			continue
		}
		fullPath := filepath.Join(resultsDir, name)
		raw, err := os.ReadFile(fullPath)
		if err != nil {
			continue
		}
		info, _ := entry.Info()
		created := time.Now().UTC()
		if info != nil {
			created = info.ModTime().UTC()
		}
		ta := &TestAttempt{
			Attempt:     attemptNum,
			Regressions: []string{},
			RawPath:     fullPath,
			CreatedAt:   created,
		}
		if parsed, err := parseRawReport(fullPath, raw); err == nil {
			ta.Result = parsed
			ta.Passed = parsed.Passed
			ta.Failed = parsed.Failed
			ta.Skipped = parsed.Skipped
			ta.Total = parsed.Total
			ta.DurationMS = parsed.DurationMS
			ta.Success = parsed.Success
			ta.Regressions = computeRegressions(prev, parsed)
			prev = parsed
		} else {
			ta.Error = err.Error()
		}
		out = append(out, ta)
	}
	// Sort ascending by attempt number.
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j].Attempt < out[j-1].Attempt; j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	if out == nil {
		return []*TestAttempt{}
	}
	return out
}

// SubmitSession collects final.patch, writes report.md, transitions to SUBMITTED, and tears down containers.
// It is idempotent: calling SubmitSession on an already-SUBMITTED session returns the saved report and patch.
func (m *Manager) SubmitSession(ctx context.Context, id string, runFinalTests bool) (reportMD string, patch string, err error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return "", "", err
	}

	sess.mu.Lock()
	if sess.State == StateSubmitted && sess.ReportPath != "" {
		rp, pp := sess.ReportPath, sess.PatchPath
		sess.mu.Unlock()
		repBytes, rerr := os.ReadFile(rp)
		patchBytes, _ := os.ReadFile(pp)
		if rerr == nil {
			return string(repBytes), string(patchBytes), nil
		}
		sess.mu.Lock()
	}
	if sess.submitting {
		sess.mu.Unlock()
		return "", "", fmt.Errorf("session is already submitting")
	}
	sess.submitting = true
	isRunning := sess.env != nil && sess.manifest != nil
	sess.mu.Unlock()

	defer func() {
		sess.mu.Lock()
		sess.submitting = false
		sess.mu.Unlock()
	}()

	if runFinalTests && isRunning {
		_, _ = m.RunSessionTests(ctx, id)
	}

	attempts, _ := m.ListSessionTests(id)

	sess.mu.Lock()
	defer sess.mu.Unlock()

	repoDir := filepath.Join(sess.dir, "repository")
	var untracked []string
	if sess.BaseSHA != "" {
		patch, untracked, err = CollectPatch(repoDir, sess.BaseSHA)
		if err != nil {
			patch = ""
		}
	}
	patchPath := filepath.Join(sess.dir, "final.patch")
	_ = os.WriteFile(patchPath, []byte(patch), 0o600)

	now := time.Now().UTC()
	sess.SubmittedAt = &now
	sess.PatchPath = patchPath
	if sess.State == StateRunning || sess.State == StateExpired {
		_ = sess.setState(StateSubmitted)
	}

	reportMD = GenerateReport(sess, attempts, patch, untracked)
	reportPath := filepath.Join(sess.dir, "report.md")
	if err := os.WriteFile(reportPath, []byte(reportMD), 0o600); err != nil {
		return "", "", err
	}
	sess.ReportPath = reportPath
	_ = sess.saveJSON()
	sess.appendEvent("session_submitted", map[string]any{
		"passed_tests": sess.PassedTests,
		"failed_tests": sess.FailedTests,
		"total_tests":  sess.TotalTests,
		"report_path":  reportPath,
	})
	m.syncSessionDB(sess)

	// Clean up running containers & watcher after submit.
	if sess.watcher != nil {
		_ = sess.watcher.Close()
		sess.watcher = nil
	}
	if sess.env != nil {
		_ = m.docker.Stop(ctx, sess.env.Project, sess.env.ComposeFiles)
		sess.env = nil
	}
	cleanupSessionArtifacts(sess)
	return reportMD, patch, nil
}

// SaveSessionEvaluation writes evaluation.json and mirrors summary fields onto session metadata + SQLite.
func (m *Manager) SaveSessionEvaluation(id string, eval *CodingEvaluation) error {
	sess, err := m.GetSession(id)
	if err != nil {
		return err
	}
	if eval == nil {
		return nil
	}
	sess.mu.Lock()
	defer sess.mu.Unlock()
	if err := SaveEvaluation(sess.dir, eval); err != nil {
		return err
	}
	sess.EvalStatus = eval.Status
	sess.EvalScore = eval.Score
	sess.EvalVerdict = eval.Verdict
	sess.UpdatedAt = time.Now().UTC()
	_ = sess.saveJSON()
	m.syncSessionDB(sess)
	return nil
}

// LoadSessionDetails gathers all persisted report, patch, test, transcript, and evaluation artifacts.
func (m *Manager) LoadSessionDetails(id string) (*SessionDetails, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return nil, err
	}
	attempts, _ := m.ListSessionTests(id)
	transcript := sess.AssistantHistory()

	sess.mu.Lock()
	dir := sess.dir
	rp := sess.ReportPath
	if rp == "" {
		rp = filepath.Join(dir, "report.md")
	}
	pp := sess.PatchPath
	if pp == "" {
		pp = filepath.Join(dir, "final.patch")
	}
	sess.mu.Unlock()

	patchBytes, _ := os.ReadFile(pp)
	patch := string(patchBytes)

	var reportMD string
	if repBytes, err := os.ReadFile(rp); err == nil {
		reportMD = string(repBytes)
	} else {
		pub := sess.PublicCopy()
		reportMD = GenerateReport(&pub, attempts, patch, nil)
	}

	eval := LoadEvaluation(dir)
	if eval != nil {
		sess.mu.Lock()
		sess.EvalStatus = eval.Status
		sess.EvalScore = eval.Score
		sess.EvalVerdict = eval.Verdict
		sess.mu.Unlock()
	}

	return &SessionDetails{
		Session:           sess.PublicCopy(),
		Report:            reportMD,
		Patch:             patch,
		Attempts:          attempts,
		AssistantMessages: transcript,
		Evaluation:        eval,
	}, nil
}

// GetReport returns the rendered report.md for a session.
func (m *Manager) GetReport(id string) (string, error) {
	sess, err := m.GetSession(id)
	if err != nil {
		return "", err
	}
	sess.mu.Lock()
	rp := sess.ReportPath
	if rp == "" {
		rp = filepath.Join(sess.dir, "report.md")
	}
	sess.mu.Unlock()
	data, err := os.ReadFile(rp)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func (m *Manager) syncSessionDB(s *Session) {
	if m.repo == nil {
		return
	}
	_ = m.repo.UpsertCodingSession(&db.CodingSessionRecord{
		ID:               s.ID,
		ChallengeID:      s.ChallengeID,
		ChallengeTitle:   s.ChallengeTitle,
		ChallengeVersion: s.ChallengeVersion,
		Language:         s.Language,
		Difficulty:       s.Difficulty,
		State:            string(s.State),
		BaseSHA:          s.BaseSHA,
		DurationMinutes:  s.DurationMinutes,
		StartedAt:        s.StartedAt,
		ExpiresAt:        s.ExpiresAt,
		SubmittedAt:      s.SubmittedAt,
		PassedTests:      s.PassedTests,
		FailedTests:      s.FailedTests,
		TotalTests:       s.TotalTests,
		TestAttempts:     s.TestAttempts,
		ReportPath:       s.ReportPath,
		PatchPath:        s.PatchPath,
		EvalStatus:       s.EvalStatus,
		EvalScore:        s.EvalScore,
		EvalVerdict:      s.EvalVerdict,
	})
}

func (m *Manager) loadSessionsFromDisk() {
	entries, err := os.ReadDir(m.sessionsDir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		dir := filepath.Join(m.sessionsDir, entry.Name())
		raw, err := os.ReadFile(filepath.Join(dir, "session.json"))
		if err != nil {
			continue
		}
		var s Session
		if err := json.Unmarshal(raw, &s); err != nil {
			continue
		}
		if s.ID == "" {
			continue
		}
		s.dir = dir
		// Previous process exited: any session still marked active has no live attached runtime,
		// so mark it COMPLETED so SweepOrphansAsync() reclaims its leftover containers immediately.
		if s.State == StateRunning || s.State == StateReady || s.State == StatePreflight {
			s.State = StateCompleted
			s.UpdatedAt = time.Now().UTC()
			_ = s.saveJSON()
			s.appendEvent("session_auto_stopped", map[string]any{"reason": "server_restart"})
			m.syncSessionDB(&s)
		}
		if s.State == StateSubmitted || s.State == StateCompleted || s.State == StateExpired {
			cleanupSessionArtifacts(&s)
		}
		if manifest, err := m.registry.Get(s.ChallengeID, s.ChallengeVersion); err == nil {
			s.manifest = manifest
			s.wfs, _ = NewWorkspaceFS(filepath.Join(dir, "repository"), manifest.HideInExplorer, manifest.IgnorePaths)
		}
		if eval := LoadEvaluation(dir); eval != nil {
			s.EvalStatus = eval.Status
			s.EvalScore = eval.Score
			s.EvalVerdict = eval.Verdict
		}
		m.sessions[s.ID] = &s
	}
}

// cleanupSessionArtifacts deletes heavy workspace copies and generated compose overlays
// while keeping the compact audit trail (session.json, events.jsonl, assistant.jsonl,
// test-results/, final.patch, report.md).
func cleanupSessionArtifacts(s *Session) {
	if s == nil || s.dir == "" {
		return
	}
	_ = os.RemoveAll(filepath.Join(s.dir, "repository"))
	_ = os.Remove(filepath.Join(s.dir, "docker-compose.placementops.yml"))
}

func newSessionID() (full, short string, err error) {
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		return "", "", err
	}
	short = hex.EncodeToString(buf[:4])
	return "cl-" + hex.EncodeToString(buf), short, nil
}

func newSessionToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}
