package agent

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

const fakeAgyScript = `#!/bin/sh
case " $* " in
  *" --help "*) echo "--input-format stream-json"; exit 0 ;;
esac

for a in "$@"; do
  if [ "$a" = "--print" ] || [ "$a" = "--prompt" ]; then PRINT=1; fi
done

CONV="$FAKE_AGY_CONV"
prev=""
for a in "$@"; do
  if [ "$prev" = "--conversation" ]; then CONV="$a"; fi
  prev="$a"
done
if [ -z "$CONV" ]; then CONV="fake-conv-$$"; fi

if [ -n "$FAKE_AGY_SPAWN_LOG" ]; then
  echo "spawn $$" >> "$FAKE_AGY_SPAWN_LOG"
fi

echo "{\"event\":\"init\",\"conversation_id\":\"$CONV\",\"init\":{\"conversation_id\":\"$CONV\"}}"

if [ "$PRINT" = "1" ]; then
  echo "{\"event\":\"step_update\",\"step_update\":{\"conversation_id\":\"$CONV\",\"step_index\":1,\"state\":\"ACTIVE\",\"step_type\":\"agent_response\",\"text_delta\":\"cold reply\"}}"
  echo "{\"event\":\"result\",\"result\":{\"conversation_id\":\"$CONV\",\"status\":\"SUCCESS\",\"response\":\"cold reply\"}}"
  exit 0
fi

n=0
while IFS= read -r line; do
  n=$((n+1))
  if [ -n "$FAKE_AGY_SLOW" ]; then sleep 30; fi
  echo "{\"event\":\"step_update\",\"step_update\":{\"conversation_id\":\"$CONV\",\"step_index\":1,\"state\":\"ACTIVE\",\"step_type\":\"agent_response\",\"text_delta\":\"reply $n\"}}"
  echo "{\"event\":\"result\",\"result\":{\"conversation_id\":\"$CONV\",\"status\":\"SUCCESS\",\"response\":\"reply $n\",\"duration_seconds\":0.1,\"num_turns\":$n}}"
done
`

func writeFakeAgy(t *testing.T, dir string) string {
	t.Helper()
	path := filepath.Join(dir, "fake-agy")
	if err := os.WriteFile(path, []byte(fakeAgyScript), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}
	return path
}

func countLines(t *testing.T, path string) int {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return 0
		}
		t.Fatalf("read spawn log: %v", err)
	}
	text := strings.TrimSpace(string(data))
	if text == "" {
		return 0
	}
	return len(strings.Split(text, "\n"))
}

func TestPoolReusesWorkerPerConversation(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake agy script is POSIX-only")
	}
	dir := t.TempDir()
	bin := writeFakeAgy(t, dir)
	spawnLog := filepath.Join(dir, "spawns.log")
	t.Setenv("FAKE_AGY_SPAWN_LOG", spawnLog)
	t.Setenv("FAKE_AGY_CONV", "conv-xyz")

	pool := NewPool(PoolConfig{Binary: bin, Cwd: dir, MaxWorkers: 2, IdleTTL: time.Minute})
	defer pool.Close()

	for i := 0; i < 2; i++ {
		var texts []string
		result, err := pool.RunTurn(context.Background(), Options{Prompt: "hi", ConversationID: "conv-xyz"}, func(event Event) {
			if event.Kind == "text" {
				texts = append(texts, event.Text)
			}
		})
		if err != nil {
			t.Fatalf("turn %d: %v", i, err)
		}
		if result == nil || result.Status != "SUCCESS" {
			t.Fatalf("turn %d: unexpected result %#v", i, result)
		}
		if len(texts) == 0 {
			t.Fatalf("turn %d: expected streamed text events", i)
		}
	}

	if got := countLines(t, spawnLog); got != 1 {
		t.Fatalf("expected 1 agy spawn for a reused conversation, got %d", got)
	}
}

func TestPoolRekeysNewConversation(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake agy script is POSIX-only")
	}
	dir := t.TempDir()
	bin := writeFakeAgy(t, dir)
	spawnLog := filepath.Join(dir, "spawns.log")
	t.Setenv("FAKE_AGY_SPAWN_LOG", spawnLog)
	t.Setenv("FAKE_AGY_CONV", "learned-conv")

	pool := NewPool(PoolConfig{Binary: bin, Cwd: dir, MaxWorkers: 2, IdleTTL: time.Minute})
	defer pool.Close()

	first, err := pool.RunTurn(context.Background(), Options{Prompt: "start a new chat"}, func(Event) {})
	if err != nil {
		t.Fatalf("first turn: %v", err)
	}
	if first.ConversationID != "learned-conv" {
		t.Fatalf("expected learned conversation id, got %q", first.ConversationID)
	}

	if _, err := pool.RunTurn(context.Background(), Options{Prompt: "follow up", ConversationID: first.ConversationID}, func(Event) {}); err != nil {
		t.Fatalf("follow-up turn: %v", err)
	}

	if got := countLines(t, spawnLog); got != 1 {
		t.Fatalf("expected the re-keyed conversation to reuse one worker, got %d spawns", got)
	}
}

func TestPoolCancelKillsWorker(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake agy script is POSIX-only")
	}
	dir := t.TempDir()
	bin := writeFakeAgy(t, dir)
	spawnLog := filepath.Join(dir, "spawns.log")
	t.Setenv("FAKE_AGY_SPAWN_LOG", spawnLog)
	t.Setenv("FAKE_AGY_CONV", "conv-cancel")
	t.Setenv("FAKE_AGY_SLOW", "1")

	pool := NewPool(PoolConfig{Binary: bin, Cwd: dir, MaxWorkers: 2, IdleTTL: time.Minute})
	defer pool.Close()

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := pool.RunTurn(ctx, Options{Prompt: "slow"}, func(Event) {})
		done <- err
	}()

	select {
	case <-time.After(500 * time.Millisecond):
		cancel()
	case err := <-done:
		t.Fatalf("turn finished before cancel: %v", err)
	}

	select {
	case err := <-done:
		if err == nil {
			t.Fatal("expected cancellation error")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("turn did not stop after cancel")
	}

	if got := countLines(t, spawnLog); got != 1 {
		t.Fatalf("expected one spawned worker before cancel, got %d", got)
	}
}

func TestPoolColdModeUsesPrintPath(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake agy script is POSIX-only")
	}
	dir := t.TempDir()
	bin := writeFakeAgy(t, dir)
	spawnLog := filepath.Join(dir, "spawns.log")
	t.Setenv("FAKE_AGY_SPAWN_LOG", spawnLog)

	pool := NewPool(PoolConfig{Binary: bin, Cwd: dir, Mode: "cold"})
	defer pool.Close()

	result, err := pool.RunTurn(context.Background(), Options{Prompt: "hi"}, func(Event) {})
	if err != nil {
		t.Fatalf("cold turn: %v", err)
	}
	if result == nil || result.Response != "cold reply" {
		t.Fatalf("expected cold reply, got %#v", result)
	}
	if got := countLines(t, spawnLog); got != 1 {
		t.Fatalf("expected one cold spawn, got %d", got)
	}
}

func TestBinarySupportsStreamInput(t *testing.T) {
	dir := t.TempDir()

	withFlag := filepath.Join(dir, "with-flag")
	if err := os.WriteFile(withFlag, []byte("#!/bin/sh\necho '  --input-format stream-json'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if !BinarySupportsStreamInput(withFlag) {
		t.Fatal("expected --input-format to be detected")
	}

	withoutFlag := filepath.Join(dir, "without-flag")
	if err := os.WriteFile(withoutFlag, []byte("#!/bin/sh\necho 'no streaming support'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if BinarySupportsStreamInput(withoutFlag) {
		t.Fatal("expected missing --input-format to be reported unsupported")
	}
}

func TestRecordShimBlocksRecord(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shim script is POSIX-only")
	}
	dir := t.TempDir()
	shimDir, cleanup, err := makeRecordShim(dir)
	if err != nil {
		t.Fatalf("make shim: %v", err)
	}
	defer cleanup()

	cmd := exec.Command(filepath.Join(shimDir, "placement"), "record")
	out, err := cmd.CombinedOutput()
	if err == nil {
		t.Fatalf("expected the shim to reject record, output: %s", out)
	}
	if exitErr, ok := err.(*exec.ExitError); !ok || exitErr.ExitCode() != 2 {
		t.Fatalf("expected exit code 2, got %v (%s)", err, out)
	}
	if !strings.Contains(string(out), "direct recording is disabled") {
		t.Fatalf("unexpected shim output: %s", out)
	}
}
