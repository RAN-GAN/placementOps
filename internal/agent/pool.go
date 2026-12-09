package agent

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

// PoolConfig configures a warm worker pool.
type PoolConfig struct {
	// Binary is the agy executable. When empty it is resolved lazily.
	Binary string
	// Cwd is the workspace passed to agy (the tracker root).
	Cwd string
	// UploadsDir is added to the agy workspace once so attachments are readable.
	UploadsDir string
	// MaxWorkers caps concurrent warm processes (default 3).
	MaxWorkers int
	// IdleTTL reaps workers that have been idle this long (default 10m).
	IdleTTL time.Duration
	// Mode is "warm" (default) or "cold". Overrides PLACEMENT_AGENT_MODE.
	Mode string
	// ExtraEnv appends or overrides environment variables for spawned agy workers.
	ExtraEnv []string
	// LocalOnly disables AGY_BRIDGE_URL delegation (used by the bridge server itself).
	LocalOnly bool
}

// Pool keeps warm agy workers, one per conversation, and falls back to the cold
// single-shot runner when a warm worker cannot be used.
type Pool struct {
	cfg    PoolConfig
	cold   bool
	stop   chan struct{}
	reaped chan struct{}

	probeMu   sync.Mutex
	binary    string
	probeDone bool
	probeOK   bool

	mu      sync.Mutex
	workers map[string]*Worker
	closed  bool
}

// NewPool starts a pool and its idle reaper.
func NewPool(cfg PoolConfig) *Pool {
	if cfg.MaxWorkers <= 0 {
		cfg.MaxWorkers = 3
	}
	if cfg.IdleTTL <= 0 {
		cfg.IdleTTL = 10 * time.Minute
	}

	mode := strings.ToLower(strings.TrimSpace(cfg.Mode))
	if mode == "" {
		mode = strings.ToLower(strings.TrimSpace(os.Getenv("PLACEMENT_AGENT_MODE")))
	}

	p := &Pool{
		cfg:     cfg,
		cold:    mode == "cold",
		stop:    make(chan struct{}),
		reaped:  make(chan struct{}),
		workers: map[string]*Worker{},
	}
	go p.reapLoop()
	return p
}

// RunTurn runs a single agent turn, reusing a warm worker when possible.
func (p *Pool) RunTurn(ctx context.Context, opts Options, emit func(Event)) (*Result, error) {
	if !p.cfg.LocalOnly && bridgeURL() != "" {
		return RunViaBridge(ctx, opts, emit)
	}
	if len(p.cfg.ExtraEnv) > 0 {
		merged := make([]string, 0, len(p.cfg.ExtraEnv)+len(opts.ExtraEnv))
		merged = append(merged, p.cfg.ExtraEnv...)
		merged = append(merged, opts.ExtraEnv...)
		opts.ExtraEnv = merged
	}
	binary, err := p.binaryPath()
	if err != nil {
		return nil, err
	}
	if p.coldMode() || !p.warmSupported(binary) {
		return runWithBinary(ctx, binary, opts, emit)
	}

	key := strings.TrimSpace(opts.ConversationID)
	pending := key == ""
	if pending {
		key = fmt.Sprintf("pending-%d", time.Now().UnixNano())
	}

	worker, err := p.acquire(binary, opts.ConversationID, key)
	if err != nil {
		// Spawning failed; fall back to the proven cold path.
		return runWithBinary(ctx, binary, opts, emit)
	}

	result, runErr := worker.runTurn(ctx, BuildPromptWithSystem(opts.SystemPreamble, opts.Prompt, opts.Attachments), emit)
	if runErr != nil {
		p.remove(key, worker)
		return result, runErr
	}

	// A brand-new conversation only learns its agy id after init. Re-key the
	// worker so follow-up messages find the same warm process.
	if pending {
		if id := worker.ConversationID(); id != "" {
			p.rekey(key, id, worker)
		}
	}
	return result, nil
}

// Close reaps every worker and stops the reaper.
func (p *Pool) Close() {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.closed = true
	workers := make([]*Worker, 0, len(p.workers))
	for _, w := range p.workers {
		workers = append(workers, w)
	}
	p.workers = map[string]*Worker{}
	p.mu.Unlock()

	close(p.stop)
	<-p.reaped

	for _, w := range workers {
		w.shutdown()
	}
}

func (p *Pool) coldMode() bool { return p.cold }

func (p *Pool) binaryPath() (string, error) {
	p.probeMu.Lock()
	defer p.probeMu.Unlock()
	if p.binary == "" {
		if p.cfg.Binary != "" {
			p.binary = p.cfg.Binary
		} else {
			found, err := FindBinary()
			if err != nil {
				return "", err
			}
			p.binary = found
		}
	}
	return p.binary, nil
}

func (p *Pool) warmSupported(binary string) bool {
	p.probeMu.Lock()
	defer p.probeMu.Unlock()
	if !p.probeDone {
		p.probeOK = BinarySupportsStreamInput(binary)
		p.probeDone = true
	}
	return p.probeOK
}

func (p *Pool) acquire(binary, conversationID, key string) (*Worker, error) {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return nil, fmt.Errorf("agent pool is closed")
	}
	if w := p.workers[key]; w != nil && !w.Dead() {
		w.touch()
		p.mu.Unlock()
		return w, nil
	}
	p.mu.Unlock()

	worker, err := newWorker(binary, p.cfg, conversationID)
	if err != nil {
		return nil, err
	}

	p.mu.Lock()
	if existing := p.workers[key]; existing != nil && !existing.Dead() {
		p.mu.Unlock()
		worker.shutdown()
		return existing, nil
	}
	p.evictLocked()
	p.workers[key] = worker
	p.mu.Unlock()
	return worker, nil
}

func (p *Pool) remove(key string, worker *Worker) {
	p.mu.Lock()
	if p.workers[key] == worker {
		delete(p.workers, key)
	}
	p.mu.Unlock()
	go worker.shutdown()
}

func (p *Pool) rekey(oldKey, newKey string, worker *Worker) {
	if oldKey == newKey || newKey == "" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.workers[oldKey] == worker {
		delete(p.workers, oldKey)
	}
	if existing := p.workers[newKey]; existing == nil || existing.Dead() {
		p.workers[newKey] = worker
	}
}

// evictLocked removes the least-recently-used idle worker when the pool is at
// capacity. Callers must hold p.mu.
func (p *Pool) evictLocked() {
	if p.cfg.MaxWorkers <= 0 || len(p.workers) < p.cfg.MaxWorkers {
		return
	}
	var oldestKey string
	var oldest *Worker
	for key, worker := range p.workers {
		if worker.Busy() {
			continue
		}
		if oldest == nil || worker.LastUsed().Before(oldest.LastUsed()) {
			oldest = worker
			oldestKey = key
		}
	}
	if oldest != nil {
		delete(p.workers, oldestKey)
		go oldest.shutdown()
	}
}

func (p *Pool) reapLoop() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	defer close(p.reaped)
	for {
		select {
		case <-p.stop:
			return
		case <-ticker.C:
			p.reap()
		}
	}
}

func (p *Pool) reap() {
	p.mu.Lock()
	var expired []*Worker
	for key, worker := range p.workers {
		if worker.Busy() {
			continue
		}
		if time.Since(worker.LastUsed()) > p.cfg.IdleTTL {
			delete(p.workers, key)
			expired = append(expired, worker)
		}
	}
	p.mu.Unlock()

	for _, worker := range expired {
		go worker.shutdown()
	}
}

// BinarySupportsStreamInput reports whether the agy build advertises
// --input-format, which is required for warm workers.
func BinarySupportsStreamInput(binary string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, binary, "--help").CombinedOutput()
	if err != nil && len(out) == 0 {
		return false
	}
	return strings.Contains(string(out), "--input-format")
}
