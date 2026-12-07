package agent

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	// workerCloseGrace is how long a worker is given to exit after stdin is
	// closed before it is killed.
	workerCloseGrace = 2 * time.Second
	// workerReadyTimeout bounds how long we wait for the initial init event
	// before giving up on a freshly spawned process.
	workerReadyTimeout = 60 * time.Second
)

// Worker is a long-lived agy process driven over stream-json stdin/stdout.
// One worker serves exactly one conversation and runs at most one turn at a
// time; callers must not invoke runTurn concurrently.
type Worker struct {
	cmd         *exec.Cmd
	stdin       io.WriteCloser
	shimDir     string
	cleanupShim func()
	cleanupOnce sync.Once

	mu             sync.Mutex
	conversationID string
	current        *turnState
	stderr         lineRing
	dead           bool
	exitErr        error
	lastUsed       time.Time

	readyCh   chan struct{}
	readyOnce sync.Once
	exited    chan struct{}

	turnMu sync.Mutex
}

type turnState struct {
	parser   *streamParser
	resultCh chan turnResult
}

type turnResult struct {
	result *Result
	err    error
}

// streamInput is one NDJSON turn written to agy stdin.
type streamInput struct {
	Event   string `json:"event"`
	Message struct {
		Content string `json:"content"`
	} `json:"message"`
}

func newWorker(binary string, cfg PoolConfig, conversationID string) (*Worker, error) {
	cwd := cfg.Cwd
	if cwd == "" {
		cwd, _ = os.Getwd()
	}

	shimDir, cleanupShim, shimErr := makeRecordShim(cwd)
	if shimErr != nil {
		shimDir = ""
		cleanupShim = func() {}
	}

	args := []string{
		"--input-format", "stream-json",
		"--output-format", "stream-json",
		"--dangerously-skip-permissions",
	}
	if conversationID != "" && !IsLocalConversationID(conversationID) {
		args = append(args, "--conversation", conversationID)
	}
	if cfg.UploadsDir != "" {
		uploads := cfg.UploadsDir
		if !filepath.IsAbs(uploads) {
			uploads = filepath.Join(cwd, uploads)
		}
		if info, err := os.Stat(uploads); err == nil && info.IsDir() {
			args = append(args, "--add-dir", uploads)
		}
	}

	cmd := exec.Command(binary, args...)
	cmd.Dir = cwd
	cmd.Env = buildAgentEnv(shimDir)

	stdin, err := cmd.StdinPipe()
	if err != nil {
		cleanupShim()
		return nil, fmt.Errorf("failed to open agy stdin: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cleanupShim()
		return nil, fmt.Errorf("failed to open agy stdout: %w", err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		cleanupShim()
		return nil, fmt.Errorf("failed to open agy stderr: %w", err)
	}

	if err := cmd.Start(); err != nil {
		cleanupShim()
		return nil, fmt.Errorf("failed to start agy: %w", err)
	}

	w := &Worker{
		cmd:         cmd,
		stdin:       stdin,
		shimDir:     shimDir,
		cleanupShim: cleanupShim,
		readyCh:     make(chan struct{}),
		exited:      make(chan struct{}),
		lastUsed:    time.Now(),
	}
	if conversationID != "" {
		w.conversationID = conversationID
	}

	go w.readStdout(stdout)
	go w.readStderr(stderr)
	go w.wait()

	return w, nil
}

func (w *Worker) readStdout(r io.Reader) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 256*1024), 16*1024*1024)
	for scanner.Scan() {
		w.handleLine(scanner.Text())
	}
}

func (w *Worker) readStderr(r io.Reader) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		w.stderr.append(scanner.Text())
	}
}

func (w *Worker) handleLine(line string) {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" {
		return
	}

	// init is emitted once per process, before the first turn and possibly
	// before a turn is registered, so capture the conversation id eagerly.
	if strings.Contains(trimmed, `"init"`) {
		var envelope struct {
			Event          string `json:"event"`
			ConversationID string `json:"conversation_id"`
			Init           struct {
				ConversationID string `json:"conversation_id"`
			} `json:"init"`
		}
		if json.Unmarshal([]byte(trimmed), &envelope) == nil && envelope.Event == "init" {
			id := envelope.ConversationID
			if id == "" {
				id = envelope.Init.ConversationID
			}
			if id != "" {
				w.setReady(id)
			}
		}
	}

	w.mu.Lock()
	ts := w.current
	w.mu.Unlock()
	if ts == nil {
		// No active turn; startup/extra diagnostics are not part of the
		// per-turn event stream.
		return
	}

	ts.parser.handleLine(trimmed)
	if ts.parser.result != nil {
		select {
		case ts.resultCh <- turnResult{result: ts.parser.result}:
		default:
		}
	}
}

func (w *Worker) wait() {
	err := w.cmd.Wait()
	w.mu.Lock()
	w.dead = true
	w.exitErr = err
	w.mu.Unlock()
	close(w.exited)
	w.doCleanup()
}

func (w *Worker) doCleanup() {
	w.cleanupOnce.Do(func() {
		if w.cleanupShim != nil {
			w.cleanupShim()
		}
	})
}

// runTurn sends one prompt and streams its events until the matching result.
func (w *Worker) runTurn(ctx context.Context, content string, emit func(Event)) (*Result, error) {
	w.turnMu.Lock()
	defer w.turnMu.Unlock()

	if _, err := w.waitReady(ctx); err != nil {
		return nil, err
	}
	if w.isDead() {
		return nil, fmt.Errorf("agy worker exited before the turn started")
	}

	ts := &turnState{parser: newStreamParser(emit), resultCh: make(chan turnResult, 1)}

	w.mu.Lock()
	if w.dead {
		w.mu.Unlock()
		return nil, fmt.Errorf("agy worker exited before the turn started")
	}
	w.current = ts
	w.lastUsed = time.Now()
	w.mu.Unlock()
	defer func() {
		w.mu.Lock()
		w.current = nil
		w.mu.Unlock()
	}()

	if err := w.writeInput(content); err != nil {
		return nil, err
	}

	select {
	case result := <-ts.resultCh:
		return result.result, result.err
	case <-ctx.Done():
		w.kill()
		return nil, ctx.Err()
	case <-w.exited:
		return nil, w.exitError()
	}
}

func (w *Worker) writeInput(content string) error {
	var in streamInput
	in.Event = "user"
	in.Message.Content = content
	data, err := json.Marshal(in)
	if err != nil {
		return fmt.Errorf("failed to encode agy input: %w", err)
	}
	if _, err := io.WriteString(w.stdin, string(data)+"\n"); err != nil {
		return fmt.Errorf("failed to send prompt to agy: %w", err)
	}
	return nil
}

func (w *Worker) setReady(id string) {
	w.mu.Lock()
	w.conversationID = id
	w.mu.Unlock()
	w.readyOnce.Do(func() { close(w.readyCh) })
}

func (w *Worker) waitReady(ctx context.Context) (string, error) {
	timer := time.NewTimer(workerReadyTimeout)
	defer timer.Stop()

	select {
	case <-w.readyCh:
		return w.ConversationID(), nil
	case <-w.exited:
		return "", w.exitError()
	case <-ctx.Done():
		w.kill()
		return "", ctx.Err()
	case <-timer.C:
		w.kill()
		return "", fmt.Errorf("agy worker did not initialize within %s", workerReadyTimeout)
	}
}

// ConversationID returns the agy conversation id learned from init.
func (w *Worker) ConversationID() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.conversationID
}

// Dead reports whether the process has exited.
func (w *Worker) Dead() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.dead
}

// Busy reports whether a turn is currently in flight.
func (w *Worker) Busy() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.current != nil
}

// LastUsed is the time the worker last handled a turn.
func (w *Worker) LastUsed() time.Time {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.lastUsed
}

func (w *Worker) touch() {
	w.mu.Lock()
	w.lastUsed = time.Now()
	w.mu.Unlock()
}

func (w *Worker) isDead() bool { return w.Dead() }

func (w *Worker) exitError() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	detail := strings.TrimSpace(w.stderr.String())
	if w.exitErr != nil {
		if detail != "" {
			return fmt.Errorf("agy worker exited: %v: %s", w.exitErr, detail)
		}
		return fmt.Errorf("agy worker exited: %w", w.exitErr)
	}
	if detail != "" {
		return fmt.Errorf("agy worker exited: %s", detail)
	}
	return fmt.Errorf("agy worker exited")
}

// kill terminates the process immediately.
func (w *Worker) kill() {
	if w.stdin != nil {
		_ = w.stdin.Close()
	}
	w.mu.Lock()
	proc := w.cmd.Process
	w.mu.Unlock()
	if proc != nil {
		_ = proc.Kill()
	}
}

// shutdown closes stdin for a graceful exit, then kills the process if it does
// not exit within workerCloseGrace.
func (w *Worker) shutdown() {
	if w.stdin != nil {
		_ = w.stdin.Close()
	}
	select {
	case <-w.exited:
	case <-time.After(workerCloseGrace):
		w.kill()
		select {
		case <-w.exited:
		case <-time.After(time.Second):
		}
	}
	w.doCleanup()
}

// lineRing keeps the last few stderr lines for error reporting.
type lineRing struct {
	mu    sync.Mutex
	lines []string
}

const lineRingMax = 40

func (r *lineRing) append(line string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.lines = append(r.lines, line)
	if len(r.lines) > lineRingMax {
		r.lines = r.lines[len(r.lines)-lineRingMax:]
	}
}

func (r *lineRing) String() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return strings.Join(r.lines, "\n")
}
