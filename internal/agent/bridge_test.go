package agent

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestBridgeStatusAuthAndAvailability(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake agy script is POSIX-only")
	}
	dir := t.TempDir()
	bin := writeFakeAgy(t, dir)

	handler, cleanup := NewBridgeHandler(BridgeConfig{
		DataDir: dir,
		APIURL:  "http://127.0.0.1:18080",
		Token:   "secret-token-123",
		Binary:  bin,
	})
	defer cleanup()

	srv := httptest.NewServer(handler)
	defer srv.Close()

	// /health must succeed without auth.
	resp, err := http.Get(srv.URL + "/health")
	if err != nil {
		t.Fatalf("GET /health: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on /health, got %d", resp.StatusCode)
	}

	// /status without token must fail with 401.
	t.Setenv("AGY_BRIDGE_URL", srv.URL)
	t.Setenv("AGY_BRIDGE_TOKEN", "wrong-token")
	if st := CheckAvailability(context.Background()); st.Available {
		t.Fatalf("expected unauthorized bridge check to be unavailable, got %+v", st)
	}

	// /status with valid token must succeed.
	t.Setenv("AGY_BRIDGE_TOKEN", "secret-token-123")
	st := CheckAvailability(context.Background())
	if !st.Available || st.Mode != "bridge" || !st.Warm {
		t.Fatalf("expected available warm bridge status, got %+v", st)
	}
}

func TestBridgeTurnStreamsEventsAndInjectsAPIURL(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake agy script is POSIX-only")
	}
	dir := t.TempDir()
	bin := filepath.Join(dir, "fake-agy-env")
	script := `#!/bin/sh
case " $* " in
  *" --help "*) echo "--input-format stream-json"; exit 0 ;;
esac
echo '{"event":"init","conversation_id":"bridge-conv-1"}'
while IFS= read -r line; do
  echo "{\"event\":\"step_update\",\"step_update\":{\"conversation_id\":\"bridge-conv-1\",\"step_index\":1,\"state\":\"DONE\",\"step_type\":\"agent_response\",\"step_text\":\"api=$PLACEMENT_API_URL\"}}"
  echo "{\"event\":\"result\",\"result\":{\"conversation_id\":\"bridge-conv-1\",\"status\":\"SUCCESS\",\"response\":\"api=$PLACEMENT_API_URL\"}}"
done
`
	if err := os.WriteFile(bin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}

	handler, cleanup := NewBridgeHandler(BridgeConfig{
		DataDir: dir,
		APIURL:  "http://127.0.0.1:9090/",
		Token:   "tok-xyz",
		Binary:  bin,
	})
	defer cleanup()

	srv := httptest.NewServer(handler)
	defer srv.Close()

	t.Setenv("AGY_BRIDGE_URL", srv.URL)
	t.Setenv("AGY_BRIDGE_TOKEN", "tok-xyz")

	pool := NewPool(PoolConfig{Cwd: dir})
	defer pool.Close()

	var events []Event
	res, err := pool.RunTurn(context.Background(), Options{Prompt: "check env"}, func(ev Event) {
		events = append(events, ev)
	})
	if err != nil {
		t.Fatalf("RunTurn via bridge: %v", err)
	}
	if res == nil || res.Response != "api=http://127.0.0.1:9090" {
		t.Fatalf("expected injected PLACEMENT_API_URL in response, got %#v", res)
	}
	if res.ConversationID != "bridge-conv-1" {
		t.Fatalf("expected conversation id bridge-conv-1, got %q", res.ConversationID)
	}
	if len(events) < 2 {
		t.Fatalf("expected streamed text/result events, got %d", len(events))
	}
}

func TestBridgeCancelStopsSlowTurn(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake agy script is POSIX-only")
	}
	dir := t.TempDir()
	bin := writeFakeAgy(t, dir)
	t.Setenv("FAKE_AGY_SLOW", "1")
	t.Setenv("FAKE_AGY_CONV", "bridge-cancel-conv")

	handler, cleanup := NewBridgeHandler(BridgeConfig{
		DataDir: dir,
		APIURL:  "http://127.0.0.1:8080",
		Token:   "tok-cancel",
		Binary:  bin,
	})
	defer cleanup()

	srv := httptest.NewServer(handler)
	defer srv.Close()

	t.Setenv("AGY_BRIDGE_URL", srv.URL)
	t.Setenv("AGY_BRIDGE_TOKEN", "tok-cancel")

	done := make(chan error, 1)
	go func() {
		_, err := Run(context.Background(), Options{
			Prompt: "slow turn",
			RunKey: "rk-cancel",
		}, func(Event) {})
		done <- err
	}()

	// Wait briefly for the turn to register, then cancel via /cancel.
	cancelled := false
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if err := CancelViaBridge(context.Background(), "", "rk-cancel"); err == nil {
			cancelled = true
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if !cancelled {
		t.Fatal("CancelViaBridge did not find active turn within 3s")
	}

	select {
	case err := <-done:
		if err == nil {
			t.Fatal("expected error after cancelling bridge turn")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("bridge turn did not stop after CancelViaBridge")
	}
}

func TestMergeEnvReplacesExistingKeys(t *testing.T) {
	merged := mergeEnv(
		[]string{"PATH=/usr/bin", "HOME=/home/user"},
		[]string{"PATH=/custom/bin:/usr/bin", "PLACEMENT_API_URL=http://127.0.0.1:8080"},
	)
	joined := strings.Join(merged, "\n")
	if strings.Count(joined, "PATH=") != 1 {
		t.Fatalf("expected single PATH entry, got %v", merged)
	}
	if !strings.Contains(joined, "PATH=/custom/bin:/usr/bin") {
		t.Fatalf("expected updated PATH, got %v", merged)
	}
	if !strings.Contains(joined, "PLACEMENT_API_URL=http://127.0.0.1:8080") {
		t.Fatalf("expected PLACEMENT_API_URL, got %v", merged)
	}
}
