package codinglab

import (
	"io/fs"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
)

// Watcher observes a session workspace directory for external changes,
// debounces bursts of events, and broadcasts filtered relative paths.
type Watcher struct {
	wfs      *WorkspaceFS
	fsw      *fsnotify.Watcher
	debounce time.Duration

	mu      sync.Mutex
	subs    map[chan []string]struct{}
	closed  bool
	closeCh chan struct{}
}

// NewWatcher starts watching wfs.Root() for changes outside hidden/ignored paths.
func NewWatcher(wfs *WorkspaceFS, debounce time.Duration) (*Watcher, error) {
	if debounce <= 0 {
		debounce = 150 * time.Millisecond
	}
	fsw, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	w := &Watcher{
		wfs:      wfs,
		fsw:      fsw,
		debounce: debounce,
		subs:     make(map[chan []string]struct{}),
		closeCh:  make(chan struct{}),
	}
	_ = w.addTree(wfs.Root())
	go w.loop()
	return w, nil
}

func (w *Watcher) addTree(dir string) error {
	return filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || !d.IsDir() {
			return nil
		}
		rel, relErr := filepath.Rel(w.wfs.Root(), p)
		if relErr != nil {
			return nil
		}
		slashRel := filepath.ToSlash(rel)
		if slashRel != "." && w.wfs.IsHidden(slashRel) {
			return filepath.SkipDir
		}
		_ = w.fsw.Add(p)
		return nil
	})
}

// Subscribe returns a channel receiving debounced batches of changed relative paths and an unsubscribe func.
func (w *Watcher) Subscribe() (<-chan []string, func()) {
	ch := make(chan []string, 16)
	w.mu.Lock()
	if !w.closed {
		w.subs[ch] = struct{}{}
	} else {
		close(ch)
	}
	w.mu.Unlock()
	unsub := func() {
		w.mu.Lock()
		if _, ok := w.subs[ch]; ok {
			delete(w.subs, ch)
			close(ch)
		}
		w.mu.Unlock()
	}
	return ch, unsub
}

// Close stops watching and closes all subscriber channels.
func (w *Watcher) Close() error {
	w.mu.Lock()
	if w.closed {
		w.mu.Unlock()
		return nil
	}
	w.closed = true
	close(w.closeCh)
	for ch := range w.subs {
		delete(w.subs, ch)
		close(ch)
	}
	w.mu.Unlock()
	return w.fsw.Close()
}

func (w *Watcher) loop() {
	pending := make(map[string]struct{})
	timer := time.NewTimer(time.Hour)
	timer.Stop()
	timerActive := false

	flush := func() {
		if len(pending) == 0 {
			return
		}
		batch := make([]string, 0, len(pending))
		for p := range pending {
			batch = append(batch, p)
		}
		pending = make(map[string]struct{})
		timerActive = false

		w.mu.Lock()
		for ch := range w.subs {
			select {
			case ch <- batch:
			default:
			}
		}
		w.mu.Unlock()
	}

	for {
		select {
		case <-w.closeCh:
			timer.Stop()
			return
		case ev, ok := <-w.fsw.Events:
			if !ok {
				timer.Stop()
				return
			}
			rel, err := filepath.Rel(w.wfs.Root(), ev.Name)
			if err != nil {
				continue
			}
			slashRel := strings.TrimPrefix(filepath.ToSlash(rel), "./")
			if slashRel == "." || slashRel == "" || w.wfs.IsHidden(slashRel) {
				continue
			}
			if ev.Op&fsnotify.Create != 0 {
				_ = w.addTree(ev.Name)
			}
			pending[slashRel] = struct{}{}
			if !timerActive {
				timer.Reset(w.debounce)
				timerActive = true
			}
		case <-timer.C:
			flush()
		case _, ok := <-w.fsw.Errors:
			if !ok {
				timer.Stop()
				return
			}
		}
	}
}
