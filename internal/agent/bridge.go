package agent

import (
	"bufio"
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"placement-tracker/internal/models"
)

const bridgeStatusTimeout = 2 * time.Second

// BridgeConfig configures the host-side agy HTTP bridge server.
type BridgeConfig struct {
	Host    string
	Port    int
	DataDir string
	APIURL  string
	Token   string
	Binary  string
}

// BridgeTurnRequest is sent by the containerized server to execute an agy turn
// on the host machine.
type BridgeTurnRequest struct {
	Prompt         string                `json:"prompt"`
	SystemPreamble string                `json:"system_preamble,omitempty"`
	ConversationID string                `json:"conversation_id,omitempty"`
	Attachments    []models.UploadedFile `json:"attachments,omitempty"`
	Mode           string                `json:"mode,omitempty"`
	RunKey         string                `json:"run_key,omitempty"`
}

// BridgeCancelRequest cancels an in-flight turn on the bridge server.
type BridgeCancelRequest struct {
	ConversationID string `json:"conversation_id,omitempty"`
	RunKey         string `json:"run_key,omitempty"`
}

func bridgeURL() string {
	return strings.TrimRight(strings.TrimSpace(os.Getenv("AGY_BRIDGE_URL")), "/")
}

func bridgeToken() string {
	return strings.TrimSpace(os.Getenv("AGY_BRIDGE_TOKEN"))
}

// NewBridgeHandler builds the HTTP handler for the host agy bridge and returns
// a cleanup function that shuts down its warm worker pool.
func NewBridgeHandler(cfg BridgeConfig) (http.Handler, func()) {
	dataDir := strings.TrimSpace(cfg.DataDir)
	if dataDir == "" {
		dataDir, _ = os.Getwd()
	}

	var extraEnv []string
	if apiURL := strings.TrimRight(strings.TrimSpace(cfg.APIURL), "/"); apiURL != "" {
		extraEnv = append(extraEnv, "PLACEMENT_API_URL="+apiURL)
	}
	if exePath, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exePath)
		currentPath := os.Getenv("PATH")
		if currentPath == "" {
			extraEnv = append(extraEnv, "PATH="+exeDir)
		} else {
			extraEnv = append(extraEnv, "PATH="+exeDir+string(os.PathListSeparator)+currentPath)
		}
	}

	pool := NewPool(PoolConfig{
		Binary:     cfg.Binary,
		Cwd:        dataDir,
		UploadsDir: filepath.Join(dataDir, "data", "uploads"),
		MaxWorkers: 3,
		IdleTTL:    10 * time.Minute,
		ExtraEnv:   extraEnv,
		LocalOnly:  true,
	})

	var cancelMu sync.Mutex
	cancels := map[string]context.CancelFunc{}
	registerCancel := func(keys []string, cancel context.CancelFunc) {
		cancelMu.Lock()
		defer cancelMu.Unlock()
		for _, k := range keys {
			if k != "" {
				cancels[k] = cancel
			}
		}
	}
	unregisterCancel := func(keys []string, cancel context.CancelFunc) {
		cancelMu.Lock()
		defer cancelMu.Unlock()
		for _, k := range keys {
			if k != "" {
				delete(cancels, k)
			}
		}
	}

	authorized := func(r *http.Request) bool {
		if cfg.Token == "" {
			return true
		}
		auth := strings.TrimSpace(r.Header.Get("Authorization"))
		const prefix = "Bearer "
		if !strings.HasPrefix(auth, prefix) {
			return false
		}
		got := strings.TrimSpace(strings.TrimPrefix(auth, prefix))
		if len(got) != len(cfg.Token) {
			return false
		}
		return subtle.ConstantTimeCompare([]byte(got), []byte(cfg.Token)) == 1
	}

	mux := http.NewServeMux()

	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	})

	mux.HandleFunc("/status", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if !authorized(r) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		var (
			bin string
			err error
		)
		if cfg.Binary != "" {
			bin = cfg.Binary
			if info, statErr := os.Stat(bin); statErr != nil || info.IsDir() {
				err = fmt.Errorf("configured binary %q is not available", bin)
			}
		} else {
			bin, err = FindBinary()
		}
		st := Status{
			Available: err == nil,
			Path:      bin,
			Mode:      "bridge",
		}
		if err != nil {
			st.Error = err.Error()
		} else {
			st.Warm = BinarySupportsStreamInput(bin)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(st)
	})

	mux.HandleFunc("/turn", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if !authorized(r) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}

		var req BridgeTurnRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		if strings.TrimSpace(req.Prompt) == "" && len(req.Attachments) == 0 {
			http.Error(w, "prompt or attachments required", http.StatusBadRequest)
			return
		}

		flusher, ok := w.(http.Flusher)
		if !ok {
			http.Error(w, "streaming not supported", http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache, no-transform")
		w.Header().Set("X-Accel-Buffering", "no")
		w.WriteHeader(http.StatusOK)
		flusher.Flush()

		turnCtx, cancel := context.WithCancel(r.Context())
		defer cancel()

		keys := []string{strings.TrimSpace(req.ConversationID), strings.TrimSpace(req.RunKey)}
		registerCancel(keys, cancel)
		defer func() {
			unregisterCancel(keys, cancel)
		}()

		var writeMu sync.Mutex
		writeEvent := func(ev Event) {
			data, err := json.Marshal(ev)
			if err != nil {
				return
			}
			writeMu.Lock()
			_, _ = w.Write(append(data, '\n'))
			flusher.Flush()
			writeMu.Unlock()
		}

		opts := Options{
			Prompt:         req.Prompt,
			SystemPreamble: req.SystemPreamble,
			ConversationID: req.ConversationID,
			Cwd:            dataDir,
			Attachments:    req.Attachments,
			ExtraEnv:       extraEnv,
		}

		var resultEmitted bool
		emit := func(ev Event) {
			if ev.ConversationID != "" {
				cancelMu.Lock()
				cancels[ev.ConversationID] = cancel
				cancelMu.Unlock()
				keys = append(keys, ev.ConversationID)
			}
			if ev.Kind == "result" {
				resultEmitted = true
			}
			writeEvent(ev)
		}

		var (
			res    *Result
			runErr error
		)
		if strings.EqualFold(strings.TrimSpace(req.Mode), "cold") {
			bin, err := pool.binaryPath()
			if err != nil {
				runErr = err
			} else {
				res, runErr = runWithBinary(turnCtx, bin, opts, emit)
			}
		} else {
			res, runErr = pool.RunTurn(turnCtx, opts, emit)
		}

		if res != nil && !resultEmitted {
			writeEvent(Event{
				Kind:           "result",
				ConversationID: res.ConversationID,
				Result:         res,
			})
		}
		if runErr != nil {
			writeEvent(Event{
				Kind:    "bridge_error",
				Message: runErr.Error(),
			})
		}
	})

	mux.HandleFunc("/cancel", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if !authorized(r) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		var req BridgeCancelRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, "invalid request body", http.StatusBadRequest)
			return
		}

		cancelMu.Lock()
		var cancel context.CancelFunc
		if id := strings.TrimSpace(req.ConversationID); id != "" {
			cancel = cancels[id]
		}
		if cancel == nil {
			if rk := strings.TrimSpace(req.RunKey); rk != "" {
				cancel = cancels[rk]
			}
		}
		cancelMu.Unlock()

		if cancel == nil {
			http.Error(w, "no active turn matching identifier", http.StatusNotFound)
			return
		}
		cancel()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"cancelling"}`))
	})

	return mux, pool.Close
}

// StartBridgeServer runs the host agy bridge until ctx is cancelled.
func StartBridgeServer(ctx context.Context, cfg BridgeConfig) error {
	host := strings.TrimSpace(cfg.Host)
	if host == "" {
		host = "0.0.0.0"
	}
	port := cfg.Port
	if port <= 0 {
		port = 8091
	}

	handler, cleanup := NewBridgeHandler(cfg)
	defer cleanup()

	addr := net.JoinHostPort(host, strconv.Itoa(port))
	srv := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
		return nil
	case err := <-errCh:
		return err
	}
}

// CheckBridgeStatus queries the configured host agy bridge /status endpoint.
func CheckBridgeStatus(ctx context.Context) (Status, error) {
	base := bridgeURL()
	if base == "" {
		return Status{Available: false, Mode: "bridge", Error: "AGY_BRIDGE_URL is not configured"}, fmt.Errorf("AGY_BRIDGE_URL is not configured")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	reqCtx, cancel := context.WithTimeout(ctx, bridgeStatusTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, base+"/status", nil)
	if err != nil {
		return Status{Available: false, Mode: "bridge", Error: err.Error()}, err
	}
	if tok := bridgeToken(); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	client := &http.Client{Timeout: bridgeStatusTimeout}
	resp, err := client.Do(req)
	if err != nil {
		msg := fmt.Sprintf("host agy bridge unreachable at %s: %v", base, err)
		return Status{Available: false, Mode: "bridge", Error: msg}, errors.New(msg)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		msg := fmt.Sprintf("host agy bridge returned %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
		return Status{Available: false, Mode: "bridge", Error: msg}, errors.New(msg)
	}

	var st Status
	if err := json.NewDecoder(resp.Body).Decode(&st); err != nil {
		return Status{Available: false, Mode: "bridge", Error: err.Error()}, err
	}
	st.Mode = "bridge"
	if !st.Available && st.Error == "" {
		st.Error = "agy is unavailable on the host bridge"
	}
	return st, nil
}

// RunViaBridge forwards a turn to the configured host agy bridge and streams
// normalized events into emit.
func RunViaBridge(ctx context.Context, opts Options, emit func(Event)) (*Result, error) {
	base := bridgeURL()
	if base == "" {
		return nil, fmt.Errorf("AGY_BRIDGE_URL is not configured")
	}
	if ctx == nil {
		ctx = context.Background()
	}

	payload := BridgeTurnRequest{
		Prompt:         opts.Prompt,
		SystemPreamble: opts.SystemPreamble,
		ConversationID: opts.ConversationID,
		Attachments:    opts.Attachments,
		RunKey:         opts.RunKey,
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("failed to encode bridge request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/turn", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if tok := bridgeToken(); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	transport := &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   5 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ResponseHeaderTimeout: 30 * time.Second,
	}
	client := &http.Client{Transport: transport}
	resp, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			cancelCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			_ = CancelViaBridge(cancelCtx, opts.ConversationID, opts.RunKey)
			cancel()
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("host agy bridge request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		errBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("host agy bridge returned %d: %s", resp.StatusCode, strings.TrimSpace(string(errBody)))
	}

	var (
		lastResult *Result
		bridgeErr  error
	)
	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 256*1024), 16*1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var ev Event
		if err := json.Unmarshal([]byte(line), &ev); err != nil {
			continue
		}
		if ev.Kind == "bridge_error" {
			if ev.Message != "" {
				bridgeErr = errors.New(ev.Message)
			}
			continue
		}
		if ev.Kind == "result" && ev.Result != nil {
			lastResult = ev.Result
		}
		if emit != nil {
			emit(ev)
		}
	}

	if ctxErr := ctx.Err(); ctxErr != nil {
		cancelCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = CancelViaBridge(cancelCtx, opts.ConversationID, opts.RunKey)
		cancel()
		return lastResult, ctxErr
	}
	if scanErr := scanner.Err(); scanErr != nil {
		return lastResult, fmt.Errorf("failed to read bridge stream: %w", scanErr)
	}
	if bridgeErr != nil {
		return lastResult, bridgeErr
	}
	if lastResult == nil {
		return nil, fmt.Errorf("host agy bridge stream finished without a result event")
	}
	return lastResult, nil
}

// ErrBridgeTurnNotFound is returned by CancelViaBridge when the bridge has no
// active turn matching the requested conversation or run key.
var ErrBridgeTurnNotFound = errors.New("no active turn on host bridge")

// CancelViaBridge requests cancellation of an active turn on the host bridge.
func CancelViaBridge(ctx context.Context, conversationID, runKey string) error {
	base := bridgeURL()
	if base == "" {
		return fmt.Errorf("AGY_BRIDGE_URL is not configured")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	reqCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	body, err := json.Marshal(BridgeCancelRequest{
		ConversationID: strings.TrimSpace(conversationID),
		RunKey:         strings.TrimSpace(runKey),
	})
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, base+"/cancel", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if tok := bridgeToken(); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return ErrBridgeTurnNotFound
	}
	if resp.StatusCode != http.StatusOK {
		errBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("bridge cancel returned %d: %s", resp.StatusCode, strings.TrimSpace(string(errBody)))
	}
	return nil
}
