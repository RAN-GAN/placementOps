package interview

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"placement-tracker/internal/agent"
	"placement-tracker/internal/memory"
	"placement-tracker/internal/models"
)

type ptyProcess interface {
	Read(p []byte) (int, error)
	Write(p []byte) (int, error)
	Resize(cols, rows uint16) error
	Close() error
	CloseOutput() error
	Wait() error
	TerminateGraceful()
	TerminateForce()
	IsBenignReadErr(err error) bool
}

func fmtErrPTYStart(err error) error {
	return fmt.Errorf("failed to allocate PTY for agy: %w", err)
}

const maxBacklog = 256 * 1024

// StagedFile describes a file explicitly authorized during setup that should be
// staged into the isolated session directory before agy launches.
type StagedFile struct {
	DisplayName string
	SourcePath  string
}

// Manager owns the active spoken mock interview PTY session.
type Manager struct {
	cfg ManagerConfig

	mu       sync.Mutex
	active   *Session
	sessions map[string]*Session

	probeMu sync.Mutex
	probeAt time.Time
	probeAv *Availability
}

// NewManager creates a mock interview PTY session manager.
func NewManager(cfg ManagerConfig) *Manager {
	return &Manager{
		cfg:      cfg.withDefaults(),
		sessions: map[string]*Session{},
	}
}

// CheckAvailability checks agy binary, version, Google OAuth status, and PTY support.
func (m *Manager) CheckAvailability(ctx context.Context, refresh bool) Availability {
	supported, unsupportedMsg := ptySupported()
	if !supported {
		return Availability{
			Available:    false,
			PTYSupported: false,
			Error:        unsupportedMsg,
		}
	}
	av := Availability{PTYSupported: true}

	binary := m.cfg.Binary
	if binary == "" {
		found, err := agent.FindBinary()
		if err != nil {
			av.Available = false
			av.Error = err.Error() + ". Install agy or set AGY_BIN to enable spoken Mock Interviews."
			return av
		}
		binary = found
	}
	av.Available = true
	av.Path = binary

	m.mu.Lock()
	if m.active != nil && !m.active.IsEnded() {
		av.ActiveSessionID = m.active.ID()
		av.ActiveState = string(m.active.State())
	}
	m.mu.Unlock()

	m.probeMu.Lock()
	cached := m.probeAv
	fresh := cached != nil && cached.Path == binary && time.Since(m.probeAt) < 30*time.Second
	m.probeMu.Unlock()

	if !refresh && fresh {
		av.Version = cached.Version
		av.Authenticated = cached.Authenticated
		av.AuthMode = cached.AuthMode
		av.AuthDetail = cached.AuthDetail
		return av
	}

	probeCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()

	env := filterInterviewEnv(os.Environ(), m.cfg.ExtraEnv)
	if verOut, verErr := runProbeCmd(probeCtx, binary, env, "--version"); verErr == nil {
		av.Version = strings.TrimSpace(verOut)
	}
	authOut, authErr := runProbeCmd(probeCtx, binary, env, "login", "--status")
	authText := strings.TrimSpace(authOut)
	if authErr == nil {
		av.Authenticated = true
		av.AuthMode = "cli_login"
		if authText == "" {
			authText = "Signed in"
		}
		av.AuthDetail = authText
	} else if hasDesktopAuthSession(env) {
		av.Authenticated = true
		av.AuthMode = "keyring_auto"
		av.AuthDetail = "Keyring / IDE session (auto sign-in on launch)"
	} else {
		av.Authenticated = false
		av.AuthMode = "sign_in_required"
		if authText != "" {
			av.AuthDetail = authText
		} else {
			av.AuthDetail = "Not signed in; run `agy login`"
		}
	}

	m.probeMu.Lock()
	copyAv := av
	m.probeAv = &copyAv
	m.probeAt = time.Now()
	m.probeMu.Unlock()

	return av
}

func runProbeCmd(ctx context.Context, binary string, env []string, args ...string) (string, error) {
	var cmd *exec.Cmd
	if runtime.GOOS == "windows" {
		ext := strings.ToLower(filepath.Ext(binary))
		if ext == ".cmd" || ext == ".bat" {
			comspec := strings.TrimSpace(os.Getenv("COMSPEC"))
			if comspec == "" {
				comspec = "cmd.exe"
			}
			cmdArgs := append([]string{"/c", binary}, args...)
			cmd = exec.CommandContext(ctx, comspec, cmdArgs...)
		}
	}
	if cmd == nil {
		cmd = exec.CommandContext(ctx, binary, args...)
	}
	cmd.Env = env
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func envLookup(env []string, key string) string {
	for _, kv := range env {
		if k, v, ok := strings.Cut(kv, "="); ok && (k == key || (runtime.GOOS == "windows" && strings.EqualFold(k, key))) {
			return v
		}
	}
	return ""
}

// hasDesktopAuthSession detects Antigravity IDE / desktop keyring state on the
// host when `agy login --status` reports not signed in yet still auto-authenticates
// on interactive launch.
func hasDesktopAuthSession(env []string) bool {
	var roots []string
	for _, key := range []string{"HOME", "USERPROFILE"} {
		if v := strings.TrimSpace(envLookup(env, key)); v != "" {
			roots = append(roots, v)
		}
	}
	for _, home := range roots {
		for _, rel := range []string{
			filepath.Join(".config", "Antigravity"),
			filepath.Join(".config", "antigravity"),
			filepath.Join(".gemini", "antigravity-cli", "installation_id"),
			filepath.Join(".gemini", "antigravity"),
		} {
			if _, err := os.Stat(filepath.Join(home, rel)); err == nil {
				return true
			}
		}
	}
	if runtime.GOOS == "windows" {
		for _, key := range []string{"APPDATA", "LOCALAPPDATA"} {
			if base := strings.TrimSpace(envLookup(env, key)); base != "" {
				for _, rel := range []string{"Antigravity", "antigravity"} {
					if _, err := os.Stat(filepath.Join(base, rel)); err == nil {
						return true
					}
				}
			}
		}
	}
	return false
}

// Start launches agy inside a freshly isolated session directory using a PTY.
func (m *Manager) Start(ctx context.Context, setup SetupContext, staged []StagedFile, onEnd func(*Session)) (*Session, error) {
	_ = ctx

	binary := m.cfg.Binary
	if binary == "" {
		found, err := agent.FindBinary()
		if err != nil {
			return nil, fmt.Errorf("agy CLI unavailable: %w", err)
		}
		binary = found
	}

	m.mu.Lock()
	if m.active != nil && !m.active.IsEnded() {
		m.mu.Unlock()
		return nil, ErrSessionActive
	}
	m.mu.Unlock()

	sessionDir, err := os.MkdirTemp("", "placement-mock-interview-*")
	if err != nil {
		return nil, fmt.Errorf("failed to create isolated session directory: %w", err)
	}

	if len(staged) > 0 {
		authDir := filepath.Join(sessionDir, "authorized")
		if mkErr := os.MkdirAll(authDir, 0o700); mkErr != nil {
			_ = os.RemoveAll(sessionDir)
			return nil, fmt.Errorf("failed to create authorized file staging directory: %w", mkErr)
		}
		for i, sf := range staged {
			if strings.TrimSpace(sf.SourcePath) == "" {
				continue
			}
			base := filepath.Base(sf.DisplayName)
			if base == "" || base == "." || base == string(filepath.Separator) {
				base = fmt.Sprintf("context-%d", i+1)
			}
			dstPath := filepath.Join(authDir, fmt.Sprintf("%d_%s", i+1, base))
			if copyErr := copyFile(sf.SourcePath, dstPath); copyErr != nil {
				_ = os.RemoveAll(sessionDir)
				return nil, fmt.Errorf("failed to stage authorized file %q: %w", sf.DisplayName, copyErr)
			}
			setup.AuthorizedPaths = append(setup.AuthorizedPaths, filepath.ToSlash(filepath.Join("authorized", filepath.Base(dstPath))))
		}
	}

	// Stage a live working-memory file inside authorized/session_memory.md so agy can
	// consult an exact running ledger of prior memories, pinned facts, and candidate claims.
	liveMemRel := filepath.ToSlash(filepath.Join("authorized", "session_memory.md"))
	liveMemAbs := filepath.Join(sessionDir, "authorized", "session_memory.md")
	if mkErr := os.MkdirAll(filepath.Dir(liveMemAbs), 0o700); mkErr != nil {
		_ = os.RemoveAll(sessionDir)
		return nil, fmt.Errorf("failed to create live memory directory: %w", mkErr)
	}
	initialMemContent := strings.TrimSpace(setup.LiveMemoryContent)
	if initialMemContent == "" {
		initialMemContent = memory.BuildLiveWorkingMemoryMarkdown(setup.LearnedMemories, nil, nil)
	}
	if writeErr := os.WriteFile(liveMemAbs, []byte(initialMemContent), 0o600); writeErr != nil {
		_ = os.RemoveAll(sessionDir)
		return nil, fmt.Errorf("failed to initialize live session memory: %w", writeErr)
	}
	setup.LiveMemoryPath = liveMemRel
	hasLiveMemAuth := false
	for _, ap := range setup.AuthorizedPaths {
		if ap == liveMemRel {
			hasLiveMemAuth = true
			break
		}
	}
	if !hasLiveMemAuth {
		setup.AuthorizedPaths = append(setup.AuthorizedPaths, liveMemRel)
	}

	prompt := BuildInterviewPrompt(setup)
	if writeErr := os.WriteFile(filepath.Join(sessionDir, "GEMINI.md"), []byte(prompt), 0o600); writeErr != nil {
		_ = os.RemoveAll(sessionDir)
		return nil, fmt.Errorf("failed to stage interview instructions: %w", writeErr)
	}
	env := filterInterviewEnv(os.Environ(), m.cfg.ExtraEnv)
	agyLogPath := filepath.Join(sessionDir, "agy.log")
	ptyProc, err := startPTY(binary, sessionDir, env, defaultPTYCols, defaultPTYRows, "--log-file", agyLogPath)
	if err != nil {
		removeSessionDir(sessionDir)
		return nil, err
	}

	now := time.Now().UTC()
	s := &Session{
		id:              newSessionID(),
		cfg:             m.cfg,
		pty:             ptyProc,
		sessionDir:      sessionDir,
		agyLogPath:      agyLogPath,
		liveMemoryPath:  liveMemAbs,
		learnedMemories: append([]models.CandidateMemory(nil), setup.LearnedMemories...),
		startedAt:       now,
		state:           StateStarting,
		analyzer:        newOutputAnalyzer(),
		subs:            map[chan Event]struct{}{},
		readDone:        make(chan struct{}),
		exited:          make(chan struct{}),
		stopCh:          make(chan struct{}),
		onEnd:           onEnd,
	}

	s.recordEvent(Event{
		Type:      "status",
		State:     StateStarting,
		Code:      "usage_reminder",
		Message:   "Preparing agy in an isolated directory... Wait for 'Interview Started' before speaking. Watch `/usage` on trial Pro quotas.",
		Timestamp: now.UnixMilli(),
	})

	m.mu.Lock()
	m.active = s
	m.sessions[s.id] = s
	m.mu.Unlock()

	go s.readLoop()
	go s.waitLoop(func() {
		m.mu.Lock()
		if m.active == s {
			m.active = nil
		}
		m.mu.Unlock()
	})
	go s.authWatchdogLoop()
	if !m.cfg.DisableAutoVoice {
		go s.autoTriggerVoiceLoop()
	}

	return s, nil
}

// Get returns a session by ID.
func (m *Manager) Get(id string) (*Session, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessions[id]
	if !ok {
		return nil, ErrSessionNotFound
	}
	return s, nil
}

// Close stops any active session and waits for process cleanup.
func (m *Manager) Close() {
	m.mu.Lock()
	s := m.active
	m.mu.Unlock()
	if s != nil {
		_ = s.StopWithReason("server_shutdown")
	}
}

// Session represents one live agy PTY mock interview process.
type Session struct {
	id         string
	cfg        ManagerConfig
	pty        ptyProcess
	sessionDir string
	startedAt  time.Time
	onEnd      func(*Session)

	mu               sync.Mutex
	memoryMu         sync.Mutex
	agyLogPath       string
	liveMemoryPath   string
	learnedMemories  []models.CandidateMemory
	pinnedFacts      []string
	state            SessionState
	endReason        string
	ended            bool
	endedAt          time.Time
	exitErr          error
	ptyClosed        bool
	voiceSent        bool
	trustSent        bool
	startSignalSent  bool
	agentEndSent     bool
	candidateEndSent bool
	muted            bool
	lastOutputAt     time.Time
	lastNoteSentAt   time.Time
	lastAltMSentAt   time.Time
	analyzer        *outputAnalyzer
	backlog         []Event
	backlogSz       int
	subs            map[chan Event]struct{}

	stopOnce sync.Once
	stopCh   chan struct{}
	readDone chan struct{}
	exited   chan struct{}
}

// ID returns the session identifier.
func (s *Session) ID() string { return s.id }

// SessionDir returns the isolated temporary workspace path for the session.
func (s *Session) SessionDir() string { return s.sessionDir }

// StartedAt returns the UTC start time of the session.
func (s *Session) StartedAt() time.Time { return s.startedAt }

// State returns the current session state.
func (s *Session) State() SessionState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state
}

// EndReason returns why the session ended (e.g., user_stopped, agent_ended, disconnected).
func (s *Session) EndReason() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.endReason
}

// EndedAt returns when the process exited.
func (s *Session) EndedAt() time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.endedAt
}

// IsEnded reports whether the underlying process has exited.
func (s *Session) IsEnded() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ended
}

// TranscriptSnapshot returns a copy of parsed speaker turns and cleaned raw lines.
func (s *Session) TranscriptSnapshot() ([]models.InterviewTurn, string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.analyzer.transcript.snapshot()
}

// SubscriberCount returns the number of active WebSocket subscribers.
func (s *Session) SubscriberCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.subs)
}

// LogsSnapshot returns current parsed turns, raw PTY lines, and the tail of agy's internal log file.
func (s *Session) LogsSnapshot() ([]models.InterviewTurn, string, string) {
	s.mu.Lock()
	turns, rawLog := s.analyzer.transcript.snapshot()
	logPath := s.agyLogPath
	s.mu.Unlock()

	var agyLog string
	if logPath != "" {
		if data, err := os.ReadFile(logPath); err == nil {
			if len(data) > 65536 {
				data = data[len(data)-65536:]
			}
			agyLog = string(data)
		}
	}
	return turns, rawLog, agyLog
}

// Subscribe registers a live event listener and returns buffered replay events
// plus an unsubscribe callback.
func (s *Session) Subscribe() ([]Event, <-chan Event, func()) {
	ch := make(chan Event, 128)
	s.mu.Lock()
	replay := make([]Event, len(s.backlog))
	copy(replay, s.backlog)
	if !s.ended {
		s.subs[ch] = struct{}{}
	} else {
		close(ch)
	}
	s.mu.Unlock()

	unsub := func() {
		s.mu.Lock()
		if _, ok := s.subs[ch]; ok {
			delete(s.subs, ch)
			close(ch)
		}
		s.mu.Unlock()
	}
	return replay, ch, unsub
}

// SendRaw writes raw terminal input (such as xterm.js capability query replies)
// directly to the PTY without appending a carriage return.
func (s *Session) SendRaw(data string) error {
	if data == "" {
		return nil
	}
	return s.writePTY([]byte(data))
}

// SendNote writes a mid-session text note or instruction to the PTY followed by CR
// and records it explicitly in the speaker transcript.
func (s *Session) SendNote(text string) error {
	cleaned := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", " "), "\n", " "))
	if cleaned == "" {
		return fmt.Errorf("note text is empty")
	}
	ptyText := cleaned
	// Leading '?' or '/' on an empty Ink input line triggers agy's shortcuts overlay
	// or slash-command menu instead of sending a prompt to the interviewer.
	if strings.HasPrefix(ptyText, "?") || strings.HasPrefix(ptyText, "/") {
		ptyText = "Note: " + ptyText
	}
	if err := s.writePTY([]byte(ptyText)); err != nil {
		return err
	}

	turn := models.InterviewTurn{
		Speaker:   "candidate",
		Text:      "[Note] " + cleaned,
		Timestamp: time.Now().UnixMilli(),
	}
	s.mu.Lock()
	turn = s.analyzer.transcript.appendExplicit(turn)
	s.lastNoteSentAt = time.Now()
	s.mu.Unlock()
	s.recordEvent(Event{
		Type:      "transcript",
		Turn:      &turn,
		Timestamp: turn.Timestamp,
	})
	_ = s.refreshLiveMemoryFile()

	time.Sleep(150 * time.Millisecond)
	err := s.writePTY([]byte("\r"))
	if err == nil && IsExplicitCandidateEndRequest(cleaned) {
		s.scheduleCandidateEnd()
	}
	return err
}

// SendMemoryAnchor records a pinned fact in the live working-memory ledger,
// updates authorized/session_memory.md on disk, and optionally sends a concise
// anchor note to the live PTY so the voice agent locks onto it immediately.
func (s *Session) SendMemoryAnchor(fact string, remindAgent bool) error {
	cleaned := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(fact, "\r\n", " "), "\n", " "))
	if cleaned == "" {
		return fmt.Errorf("memory fact is empty")
	}

	s.mu.Lock()
	dup := false
	for _, existing := range s.pinnedFacts {
		if strings.EqualFold(strings.TrimSpace(existing), cleaned) {
			dup = true
			break
		}
	}
	if !dup {
		s.pinnedFacts = append(s.pinnedFacts, cleaned)
	}
	s.mu.Unlock()

	if err := s.refreshLiveMemoryFile(); err != nil {
		return err
	}

	if !remindAgent {
		return nil
	}

	if len(cleaned) > 1200 {
		cleaned = cleaned[:1200] + "…"
	}
	ptyLine := fmt.Sprintf("[Candidate Context Anchor — Remember and probe deeper on this]: %s", cleaned)
	if err := s.writePTY([]byte(ptyLine)); err != nil {
		return err
	}

	turn := models.InterviewTurn{
		Speaker:   "candidate",
		Text:      "[Memory Anchor] " + cleaned,
		Timestamp: time.Now().UnixMilli(),
	}
	s.mu.Lock()
	turn = s.analyzer.transcript.appendExplicit(turn)
	s.lastNoteSentAt = time.Now()
	s.mu.Unlock()
	s.recordEvent(Event{
		Type:      "transcript",
		Turn:      &turn,
		Timestamp: turn.Timestamp,
	})

	time.Sleep(150 * time.Millisecond)
	return s.writePTY([]byte("\r"))
}

// PinnedFacts returns a copy of facts pinned during this session.
func (s *Session) PinnedFacts() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, len(s.pinnedFacts))
	copy(out, s.pinnedFacts)
	return out
}

// LearnedMemories returns a copy of the persistent memories loaded into this session.
func (s *Session) LearnedMemories() []models.CandidateMemory {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]models.CandidateMemory, len(s.learnedMemories))
	copy(out, s.learnedMemories)
	return out
}

// SyncMemoryFile atomically updates authorized/session_memory.md inside the session directory.
func (s *Session) SyncMemoryFile(markdown string) error {
	s.memoryMu.Lock()
	defer s.memoryMu.Unlock()

	s.mu.Lock()
	target := s.liveMemoryPath
	ended := s.ended
	s.mu.Unlock()
	if target == "" || ended {
		return nil
	}
	tmpPath := target + ".tmp"
	if err := os.WriteFile(tmpPath, []byte(markdown), 0o600); err != nil {
		return err
	}
	return os.Rename(tmpPath, target)
}

func (s *Session) refreshLiveMemoryFile() error {
	s.mu.Lock()
	if s.ended || s.liveMemoryPath == "" {
		s.mu.Unlock()
		return nil
	}
	learned := append([]models.CandidateMemory(nil), s.learnedMemories...)
	pinned := append([]string(nil), s.pinnedFacts...)
	var turns []models.InterviewTurn
	if s.analyzer != nil && s.analyzer.transcript != nil {
		turns, _ = s.analyzer.transcript.snapshot()
	}
	s.mu.Unlock()

	md := memory.BuildLiveWorkingMemoryMarkdown(learned, pinned, turns)
	return s.SyncMemoryFile(md)
}

// SendWorkspaceSnapshot forwards a code/architecture scratchpad update into the
// live PTY as a compact single-line summary while preserving full formatted text in
// the candidate's transcript.
func (s *Session) SendWorkspaceSnapshot(language, content string) error {
	raw := strings.TrimSpace(content)
	if raw == "" {
		return fmt.Errorf("workspace content is empty")
	}
	lang := strings.TrimSpace(language)
	if lang == "" {
		lang = "notes"
	}
	compact := strings.Join(strings.Fields(strings.ReplaceAll(strings.ReplaceAll(raw, "\r\n", " ; "), "\n", " ; ")), " ")
	if len(compact) > 3500 {
		compact = compact[:3500] + " ...[truncated]"
	}
	ptyLine := fmt.Sprintf("[Candidate Code / Scratchpad (%s)]: %s", lang, compact)
	if err := s.writePTY([]byte(ptyLine)); err != nil {
		return err
	}

	turn := models.InterviewTurn{
		Speaker:   "candidate",
		Text:      fmt.Sprintf("[Note] [%s scratchpad]\n%s", lang, raw),
		Timestamp: time.Now().UnixMilli(),
	}
	s.mu.Lock()
	turn = s.analyzer.transcript.appendExplicit(turn)
	s.lastNoteSentAt = time.Now()
	s.mu.Unlock()
	s.recordEvent(Event{
		Type:      "transcript",
		Turn:      &turn,
		Timestamp: turn.Timestamp,
	})

	time.Sleep(150 * time.Millisecond)
	return s.writePTY([]byte("\r"))
}

// Muted reports whether the live voice microphone is currently muted.
func (s *Session) Muted() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.muted
}

// SetMuted sets the agy live voice microphone mute state by sending F6 (\x1b[17~) when needed.
func (s *Session) SetMuted(muted bool) error {
	const ptyKeyF6 = "\x1b[17~"

	s.mu.Lock()
	if s.ended || s.ptyClosed {
		s.mu.Unlock()
		return fmt.Errorf("interview session is not running")
	}
	if s.state != StateVoiceLive {
		s.mu.Unlock()
		return fmt.Errorf("microphone mute is only available while live voice is active")
	}
	if s.muted == muted {
		s.mu.Unlock()
		return nil
	}
	prev := s.muted
	s.muted = muted
	if s.analyzer != nil {
		mCopy := muted
		s.analyzer.lastMuted = &mCopy
	}
	s.mu.Unlock()

	if err := s.writePTY([]byte(ptyKeyF6)); err != nil {
		s.mu.Lock()
		s.muted = prev
		if s.analyzer != nil {
			pCopy := prev
			s.analyzer.lastMuted = &pCopy
		}
		s.mu.Unlock()
		return err
	}

	mEvent := muted
	code := "mic_unmuted"
	msg := "Microphone unmuted."
	if muted {
		code = "mic_muted"
		msg = "Microphone muted."
	}
	s.recordEvent(Event{
		Type:      "status",
		State:     StateVoiceLive,
		Muted:     &mEvent,
		Code:      code,
		Message:   msg,
		Timestamp: time.Now().UnixMilli(),
	})
	return nil
}

// ToggleMute toggles the live voice microphone mute state and returns the new state.
func (s *Session) ToggleMute() (bool, error) {
	target := !s.Muted()
	if err := s.SetMuted(target); err != nil {
		return s.Muted(), err
	}
	return target, nil
}

// TriggerVoice sends `/voice live` followed by a brief pause and CR so Ink's
// slash-command autocomplete submits the full command reliably.
func (s *Session) TriggerVoice() error {
	s.mu.Lock()
	s.voiceSent = true
	if s.analyzer != nil {
		s.analyzer.resetVoiceForReconnect()
	}
	if s.state == StateStarting || s.state == StateVoiceLive {
		s.state = StateConnectingVoice
	}
	s.mu.Unlock()
	s.recordEvent(Event{
		Type:      "status",
		State:     StateConnectingVoice,
		Code:      "connecting_voice",
		Message:   "Starting /voice live...",
		Timestamp: time.Now().UnixMilli(),
	})
	return s.writeSlashCommand("/voice live")
}

func (s *Session) writeLineWithPause(line string) error {
	if err := s.writePTY([]byte(line)); err != nil {
		return err
	}
	time.Sleep(150 * time.Millisecond)
	return s.writePTY([]byte("\r"))
}

func (s *Session) writeSlashCommand(cmd string) error {
	return s.writeLineWithPause(cmd)
}

// Resize updates the PTY window dimensions and virtual transcript screen.
func (s *Session) Resize(cols, rows uint16) error {
	if cols == 0 || rows == 0 {
		return nil
	}
	s.mu.Lock()
	ptyProc := s.pty
	closed := s.ptyClosed || s.ended
	if s.analyzer != nil && s.analyzer.transcript != nil {
		s.analyzer.transcript.resize(int(cols), int(rows))
	}
	s.mu.Unlock()
	if closed || ptyProc == nil {
		return nil
	}
	return ptyProc.Resize(cols, rows)
}

// Stop stops the session with reason "user_stopped".
func (s *Session) Stop() error {
	return s.StopWithReason("user_stopped")
}

// StopWithReason executes clean teardown: `/voice stop`, interrupt/close PTY,
// process-group termination escalation if needed, process reap, and temp cleanup.
func (s *Session) StopWithReason(reason string) error {
	s.stopOnce.Do(func() {
		close(s.stopCh)

		s.mu.Lock()
		alreadyEnded := s.ended
		if s.endReason == "" {
			s.endReason = reason
		}
		if !alreadyEnded {
			s.state = StateStopping
		}
		s.mu.Unlock()

		if !alreadyEnded {
			msg := "Stopping voice session (/voice stop)..."
			if reason == "agent_ended" {
				msg = "Interviewer ended the mock interview. Wrapping up voice mode..."
			}
			s.recordEvent(Event{
				Type:      "status",
				State:     StateStopping,
				Code:      "voice_stopping",
				Message:   msg,
				Timestamp: time.Now().UnixMilli(),
			})

			// 1. Gracefully ask agy to stop live voice mode first (with slash-menu pause).
			_ = s.writeSlashCommand("/voice stop")
			if !s.waitExit(s.cfg.StopVoiceGrace) {
				// 2. Ask TUI to exit cleanly and send Ctrl+C interrupt.
				_ = s.writeSlashCommand("/exit")
				_ = s.writePTY([]byte("\x03"))
				_ = s.waitExit(s.cfg.StopExitGrace)
			}

			// 3. Close PTY master/ConPTY (delivers SIGHUP / CTRL_CLOSE_EVENT).
			s.closePTY()

			// 4. Escalate to process/job termination if still alive.
			if !s.waitExit(s.cfg.KillGrace) {
				if s.pty != nil {
					s.pty.TerminateGraceful()
				}
				if !s.waitExit(s.cfg.KillGrace) {
					if s.pty != nil {
						s.pty.TerminateForce()
					}
					<-s.exited
				}
			}
		} else {
			s.closePTY()
		}

		<-s.exited
		removeSessionDir(s.sessionDir)
	})
	<-s.exited
	return nil
}

func (s *Session) writePTY(data []byte) error {
	s.mu.Lock()
	ptyProc := s.pty
	closed := s.ptyClosed || s.ended
	s.mu.Unlock()
	if closed || ptyProc == nil {
		return fmt.Errorf("interview session is not running")
	}
	_, err := ptyProc.Write(data)
	return err
}

func (s *Session) closePTY() {
	s.mu.Lock()
	if !s.ptyClosed && s.pty != nil {
		s.ptyClosed = true
		_ = s.pty.Close()
	}
	s.mu.Unlock()
}

func (s *Session) waitExit(d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-s.exited:
		return true
	case <-timer.C:
		return false
	}
}

func (s *Session) authWatchdogLoop() {
	timer := time.NewTimer(s.cfg.AuthGrace)
	defer timer.Stop()

	select {
	case <-s.stopCh:
		return
	case <-s.exited:
		return
	case <-timer.C:
	}

	s.mu.Lock()
	emitAuth := !s.ended && !s.ptyClosed && !s.analyzer.authEmitted && s.analyzer.inLoginMenu && !s.analyzer.sawSignedIn
	if emitAuth {
		s.analyzer.authEmitted = true
		if s.state != StateStopping && s.state != StateStopped {
			s.state = StateAuthRequired
		}
	}
	s.mu.Unlock()

	if emitAuth {
		s.recordEvent(Event{
			Type:      "status",
			State:     StateAuthRequired,
			Code:      "auth_required",
			Message:   "agy did not auto-sign in from keyring. Run `agy login` in a terminal (or complete the sign-in prompt in the terminal below) and restart.",
			Timestamp: time.Now().UnixMilli(),
		})
	}
}

func (s *Session) autoTriggerVoiceLoop() {
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case <-s.stopCh:
			return
		case <-s.exited:
			return
		case <-ticker.C:
		}

		s.mu.Lock()
		if s.ended || s.ptyClosed || s.voiceSent || s.state == StateStopping || s.state == StateStopped {
			s.mu.Unlock()
			return
		}
		ready := s.analyzer.readyToTriggerVoice()
		quietFor := time.Since(s.lastOutputAt)
		shouldTrigger := ready && !s.lastOutputAt.IsZero() && quietFor >= s.cfg.VoiceTriggerDelay
		if shouldTrigger {
			s.voiceSent = true
			if s.state == StateStarting {
				s.state = StateConnectingVoice
			}
		}
		s.mu.Unlock()

		if shouldTrigger {
			s.recordEvent(Event{
				Type:      "status",
				State:     StateConnectingVoice,
				Code:      "connecting_voice",
				Message:   "Starting /voice live...",
				Timestamp: time.Now().UnixMilli(),
			})
			_ = s.writeSlashCommand("/voice live")
			return
		}
	}
}

func (s *Session) scheduleStartSignal() {
	go func() {
		timer := time.NewTimer(s.cfg.VoiceStartSignalDelay)
		defer timer.Stop()
		select {
		case <-s.stopCh:
			return
		case <-s.exited:
			return
		case <-timer.C:
		}
		s.mu.Lock()
		canSend := !s.ended && !s.ptyClosed && s.state == StateVoiceLive
		if canSend && s.analyzer != nil && s.analyzer.transcript != nil {
			s.analyzer.transcript.setExpectingAutoStart(true)
		}
		s.mu.Unlock()
		if canSend {
			_ = s.writeLineWithPause(autoStartSignal)
		}
	}()
}

func (s *Session) scheduleAgentEnd() {
	go func() {
		grace := s.cfg.AgentEndGrace
		if grace <= 0 {
			grace = 3500 * time.Millisecond
		}
		timer := time.NewTimer(grace)
		defer timer.Stop()
		select {
		case <-s.stopCh:
			return
		case <-s.exited:
			return
		case <-timer.C:
		}
		_ = s.StopWithReason("agent_ended")
	}()
}

// scheduleCandidateEnd ensures an explicit candidate request such as
// "End the interview" still terminates the session cleanly after a brief grace
// window even if the live voice agent ignores the request.
func (s *Session) scheduleCandidateEnd() {
	s.mu.Lock()
	if s.candidateEndSent || s.agentEndSent || s.ended {
		s.mu.Unlock()
		return
	}
	s.candidateEndSent = true
	grace := s.cfg.AgentEndGrace
	if grace <= 0 {
		grace = 3500 * time.Millisecond
	}
	s.mu.Unlock()

	go func() {
		timer := time.NewTimer(grace)
		defer timer.Stop()
		select {
		case <-s.stopCh:
			return
		case <-s.exited:
			return
		case <-timer.C:
		}
		_ = s.StopWithReason("user_stopped")
	}()
}

func (s *Session) readLoop() {
	defer func() {
		if s.pty != nil {
			_ = s.pty.CloseOutput()
		}
		close(s.readDone)
	}()
	buf := make([]byte, 8192)
	for {
		n, err := s.pty.Read(buf)
		if n > 0 {
			chunk := make([]byte, n)
			copy(chunk, buf[:n])

			s.recordEvent(Event{
				Type:      "output",
				DataB64:   base64.StdEncoding.EncodeToString(chunk),
				Timestamp: time.Now().UnixMilli(),
			})

			s.mu.Lock()
			s.lastOutputAt = time.Now()
			derived, needsTrustConfirm, endRequested := s.analyzer.feed(chunk)
			sendTrust := false
			if needsTrustConfirm && !s.trustSent {
				s.trustSent = true
				sendTrust = true
			}
			triggerAgentEnd := false
			if endRequested && !s.agentEndSent {
				s.agentEndSent = true
				triggerAgentEnd = true
			}
			sendAltM := false
			if s.analyzer.sawQueuedHint && !s.lastNoteSentAt.IsZero() &&
				time.Since(s.lastNoteSentAt) < 3*time.Second &&
				time.Since(s.lastAltMSentAt) > 800*time.Millisecond {
				s.lastAltMSentAt = time.Now()
				sendAltM = true
			}
			s.mu.Unlock()

			if sendTrust {
				_ = s.writePTY([]byte("\r"))
			}
			if sendAltM {
				_ = s.writePTY([]byte("\x1bm"))
			}

			candUpdated := false
			triggerCandidateEnd := false
			for _, ev := range derived {
				triggerStartSignal := false
				if ev.Type == "transcript" && ev.Turn != nil && ev.Turn.Speaker == "candidate" {
					candUpdated = true
					if IsExplicitCandidateEndRequest(ev.Turn.Text) {
						triggerCandidateEnd = true
					}
				}
				if ev.Type == "warning" && ev.Code == "voice_unavailable" {
					s.mu.Lock()
					isStopping := s.state == StateStopping || s.ended
					s.mu.Unlock()
					if isStopping {
						continue
					}
				}
				if ev.State != "" || ev.Muted != nil {
					s.mu.Lock()
					if ev.State != "" && s.state != StateStopping && s.state != StateStopped {
						s.state = ev.State
						if ev.State == StateVoiceLive && s.cfg.EnableAutoStartSignal && !s.startSignalSent {
							s.startSignalSent = true
							triggerStartSignal = true
						}
					}
					if ev.Muted != nil {
						s.muted = *ev.Muted
					}
					s.mu.Unlock()
				}
				s.recordEvent(ev)
				if triggerStartSignal {
					s.scheduleStartSignal()
				}
			}

			if candUpdated {
				_ = s.refreshLiveMemoryFile()
			}

			if triggerAgentEnd {
				s.scheduleAgentEnd()
			} else if triggerCandidateEnd {
				s.scheduleCandidateEnd()
			}
		}
		if err != nil {
			if !s.pty.IsBenignReadErr(err) {
				s.mu.Lock()
				stopping := s.state == StateStopping || s.ended
				s.mu.Unlock()
				if !stopping {
					s.recordEvent(Event{
						Type:      "error",
						Code:      "pty_read_error",
						Message:   "PTY stream error: " + err.Error(),
						Timestamp: time.Now().UnixMilli(),
					})
				}
			}
			return
		}
	}
}

func (s *Session) waitLoop(onExit func()) {
	err := s.pty.Wait()

	drainTimer := time.NewTimer(150 * time.Millisecond)
	select {
	case <-s.readDone:
		drainTimer.Stop()
	case <-drainTimer.C:
		s.closePTY()
		<-s.readDone
	}
	s.closePTY()

	s.mu.Lock()
	wasStopping := s.state == StateStopping
	reason := s.endReason
	s.ended = true
	s.endedAt = time.Now().UTC()
	s.exitErr = err
	var finalState SessionState
	var finalCode, finalMsg string
	if wasStopping || err == nil {
		finalState = StateStopped
		finalCode = "voice_stopped"
		if reason == "agent_ended" {
			finalMsg = "Interview ended by the interviewer. Saving transcript & generating feedback..."
		} else {
			if reason == "" {
				s.endReason = "user_stopped"
			}
			finalMsg = "Interview ended cleanly. Saving transcript & generating feedback..."
		}
	} else if s.state == StateAuthRequired {
		finalState = StateAuthRequired
		finalCode = "auth_required"
		if reason == "" {
			s.endReason = "auth_required"
		}
		finalMsg = "Session exited — Google account authentication is required for /voice live (`agy login`)."
	} else {
		finalState = StateError
		finalCode = "process_exited"
		if reason == "" {
			s.endReason = "error"
		}
		finalMsg = fmt.Sprintf("agy exited unexpectedly: %v", err)
	}
	s.state = finalState

	endTurn := models.InterviewTurn{
		Speaker:   "system",
		Text:      finalMsg,
		Timestamp: time.Now().UnixMilli(),
	}
	endTurn = s.analyzer.transcript.appendExplicit(endTurn)
	s.mu.Unlock()

	s.recordEvent(Event{
		Type:      "transcript",
		Turn:      &endTurn,
		Timestamp: endTurn.Timestamp,
	})
	s.recordEvent(Event{
		Type:      "status",
		State:     finalState,
		Code:      finalCode,
		Message:   finalMsg,
		Timestamp: time.Now().UnixMilli(),
	})

	s.mu.Lock()
	for ch := range s.subs {
		delete(s.subs, ch)
		close(ch)
	}
	s.mu.Unlock()

	close(s.exited)
	removeSessionDir(s.sessionDir)
	if onExit != nil {
		onExit()
	}
	if s.onEnd != nil {
		s.onEnd(s)
	}
}

func (s *Session) recordEvent(ev Event) {
	s.mu.Lock()
	if ev.Type == "output" {
		s.backlog = append(s.backlog, ev)
		s.backlogSz += len(ev.DataB64)
		for s.backlogSz > maxBacklog && len(s.backlog) > 1 {
			s.backlogSz -= len(s.backlog[0].DataB64)
			s.backlog = s.backlog[1:]
		}
	} else {
		s.backlog = append(s.backlog, ev)
	}

	for ch := range s.subs {
		select {
		case ch <- ev:
		default:
			if ev.Type != "output" {
				select {
				case <-ch:
				default:
				}
				select {
				case ch <- ev:
				default:
				}
			}
		}
	}
	s.mu.Unlock()
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

func removeSessionDir(dir string) {
	if dir == "" {
		return
	}
	err := os.RemoveAll(dir)
	if err == nil || runtime.GOOS != "windows" {
		return
	}
	for _, delay := range []time.Duration{15 * time.Millisecond, 35 * time.Millisecond, 75 * time.Millisecond, 150 * time.Millisecond} {
		time.Sleep(delay)
		if os.RemoveAll(dir) == nil {
			return
		}
	}
}
