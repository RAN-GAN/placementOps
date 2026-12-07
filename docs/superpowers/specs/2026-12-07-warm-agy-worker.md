# Warm `agy` Worker — Implementation Plan

Date: 2026-12-07
Scope: `internal/agent/`, `internal/server/agent.go`, `internal/server/server.go`,
`cmd/placement/main.go`, tests. No DB schema change. No frontend change required.
Related: `plan.md` P3.2 (safer agent run pipeline).

## 1. Problem

Every chat message spawns a fresh `agy` process (`internal/agent/runner.go` →
`exec.CommandContext`). Measured on this machine (`agy` 1.5.25):

| Scenario | Wall time |
| --- | --- |
| `agy --print "say ok"` | 8.7–10.9 s |
| empty prompt, no work | 6.3–6.8 s |
| second turn in the same process | +~4 s (generation only) |

Where the time goes, from `~/.gemini/antigravity-cli/log/cli-*.log`:

- language-server boot + migrations + store reconcile: ~250 ms
- `keyringAuth: loaded token ... expired=false` → authenticated: ~10 ms
- `loadCodeAssist` (~1.7 s) → `fetchAvailableModels` (~0.5 s) → second
  `loadCodeAssist` (~1.5 s) → experiments → message actually sent at **+5.6 s**
- first token at **+9.6 s**

Conclusion: the cost is **process boot + model/config discovery**, not login.
The token is read from the keyring; a "standby login" saves nothing. What we must
amortize is the ~5–6 s of per-spawn startup.

## 2. Goals / non-goals

Goals:
- Amortize `agy` startup across turns of the same conversation.
- Keep the exact existing event contract (`agent.Event`) and SSE/persistence logic.
- Preserve cancellation, 5-minute per-turn timeout, draft-only record shim.
- Keep the cold `Run()` path as a fallback for older `agy` builds / failures.

Non-goals:
- No ACP (`agy acp`) integration in this phase.
- No change to the prompt/skill semantics or the draft-confirm flow.
- No auto-recording.

## 3. Confirmed `agy` stream-json contract (verified 2026-12-07)

Input mode: `agy --input-format stream-json --output-format stream-json --dangerously-skip-permissions [--conversation <id>] [--add-dir <dir>]`

- Reads one NDJSON object per line from stdin, **runs one turn per line**.
- Input line schema: `{"event":"user","message":{"content":"..."}}`
  - `"event"` is required; only `"user"` is accepted for content.
  - `"message"` is required; `content` is a string or list of content blocks.
- Output per turn: `{"event":"init",...}` once at process start, then
  `step_update` events, then exactly one `{"event":"result","result":{...}}`
  per turn.
- `init` carries `conversation_id` (also at startup for resumed conversations).
- `result` carries `conversation_id`, `status`, `response`, `duration_seconds`
  (cumulative for the process lifetime), `num_turns` (cumulative), `usage`.
- **Streaming text is in `step_update.text_delta`**, e.g.
  `{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE",
   "step_type":"agent_response","text_delta":"hello there"}}`.
- `--conversation <id>` resumes history across processes (verified: recalled an
  earlier turn).
- Closing stdin exits gracefully (`stream input closed after N turn(s)`).
- There is **no supported interrupt/cancel input event** (`interrupt`, `cancel`,
  `control`, `stop`, `end` are all rejected: `ignoring unsupported stream input
  message event`). Cancellation must kill the process.

### Bug found while validating

`streamParser.handleStep` does not read `text_delta`. The real stream nests the
delta under `step_update.text_delta`, so live assistant text is currently
**dropped**; the UI only receives the final `result.response`. Fix bundled here.

## 4. Architecture

```
handleAgentStream (unchanged flow)
        │  s.runAgent(ctx, agent.Options, emit)
        ▼
   agent.Pool ── key = conversation id (or pending key)
        │
        ├── Worker{conversationID} ── agy process (warm)
        │      stdin  ← NDJSON turn lines
        │      stdout → per-turn streamParser → emit(Event)
        │      stderr → bounded ring buffer (attached to turn errors)
        │      shim   → temp PATH dir (draft-only), owned by worker
        │
        └── cold fallback: agent.Run (current code)
```

One worker serves one conversation, one turn at a time. Turns within a
conversation are serialized (the UI already blocks send while streaming).
Different conversations use different workers, capped and LRU-evicted.

### 4.1 `internal/agent/worker.go` (new)

```go
type Worker struct {
    id             string        // conversation id once known
    cmd            *exec.Cmd
    stdin          io.WriteCloser
    shimDir        string
    cleanupShim    func()
    stderr         *ringBuffer   // last ~32 KB
    turns          chan *turn   // dispatch channel
    done           chan struct{}
    lastUsed       time.Time
    parser         *streamParser // reset per turn
    ...
}

type turn struct {
    prompt    string
    emit      func(Event)
    result    chan turnResult   // {*Result, error}
    ctx       context.Context
}
```

Behaviour:
- Spawn: build fixed args once (`--input-format stream-json
  --output-format stream-json --dangerously-skip-permissions`,
  `[--conversation id]`, `--add-dir <root>/data/uploads`).
- Apply the record shim and `PLACEMENT_AGENT_DRAFT_ONLY=1` at **spawn** (not per
  turn). The shim dir lives as long as the worker.
- One stdout scanner goroutine for the worker lifetime. On each line, run the
  **current turn's** parser and forward events to that turn's `emit`.
- `init` at spawn resolves `conversation_id`; expose it to the pool.
- `result` ends the current turn and returns `*Result` to the caller.
- On process exit: fail the in-flight turn with stderr tail; mark worker dead so
  the pool removes it.
- Reset `parser.steps` at the start of every turn to avoid cross-turn text
  merging (step indices restart or are reused per turn).
- Per-turn timeout via `time.AfterFunc` / `context`; on expiry kill the worker
  and return a timeout error (worker cannot be interrupted cleanly).

### 4.2 `internal/agent/pool.go` (new)

```go
type PoolConfig struct {
    Binary      string        // resolved once via FindBinary
    Cwd         string
    UploadsDir  string
    MaxWorkers  int           // default 3
    IdleTTL     time.Duration // default 10m
    TurnTimeout time.Duration // default 5m
    Enabled     bool          // PLACEMENT_AGENT_MODE=warm (default) / cold
}
```

- `RunTurn(ctx, opts, emit)`:
  1. Resolve worker: existing by `opts.ConversationID`, else new worker.
  2. If new worker and a conversation id is supplied, spawn with
     `--conversation`; else spawn bare and learn the id from `init`.
  3. Enqueue the turn; guarantee at most one in-flight per worker.
  4. On `result`, return the result; on worker death, surface error and evict.
- `Close()`: close stdin for graceful exit, wait grace period, then kill.
- Reap idle workers on a ticker (`IdleTTL`).
- Cap `MaxWorkers`: evict the least-recently-used idle worker.

### 4.3 Cold fallback

`agent.Run` stays. `Pool.RunTurn` falls back to `Run` when:
- `age.Enabled == false`, or
- the binary does not advertise `--input-format` (one-time `--help` probe), or
- spawning the worker fails.

Add `PLACEMENT_AGENT_MODE=warm|cold` (default `warm`) so the user can force the
old path if a future `agy` regression appears.

## 5. Server changes

`internal/server/server.go`
- Add `agentPool *agent.Pool` to `Server`; construct in `NewServer` with the repo
  root and uploads dir; close it on shutdown.
- Add signal handling in the `web` command so workers are not orphaned on
  Ctrl+C (`cmd/placement/main.go`): on SIGINT/SIGTERM call `pool.Close()` then
  exit. (Ctrl+C reaches the process group, but explicit close is safer.)

`internal/server/agent.go`
- Replace the direct `agent.Run(...)` call with `s.agentPool.RunTurn(ctx, opts, emit)`.
- Keep all persistence, SSE event mapping, draft extraction, pipeline notify, and
  run metadata untouched.
- Fix per-run metadata: compute `duration_seconds` from wall clock per turn
  instead of `result.DurationSeconds` (which is cumulative per process), and set
  `num_turns` to 1 for the run row.
- Cancellation: `handleAgentCancel` stays; because cancel now kills the worker,
  the next turn for that conversation cold-starts (acceptable; cancel is rare).

## 6. Parser fix (both paths)

`internal/agent/runner.go` → `handleStep`:
- Include `"text_delta"` in the text lookup keys, e.g.
  `firstString(step, "step_text", "text", "text_delta", "delta", "content", "message", "response")`.

Note: `text_delta` values are deltas; `handleText` already concatenates when the
new value is not a prefix of the previous. Keep that logic.

Add regression fixtures:
- `step_update` with `text_delta` → emits cumulative `text` events.
- Two turns with reused `step_index` → text does not bleed between turns.

## 7. Lifecycle, concurrency, failure rules

| Event | Behaviour |
| --- | --- |
| New message, known conversation | reuse worker; enqueue turn |
| New message, new conversation | spawn worker, learn id from `init`, register |
| Second message while busy | serialized (UI blocks); pool rejects with 409 if bypassed |
| Idle > `IdleTTL` | close stdin → graceful exit; evict |
| Cancel / request abort | kill worker; evict; next turn cold-starts |
| Turn timeout (5 min) | kill worker; return timeout error |
| Worker exits mid-turn | fail turn with stderr tail; evict; no auto-retry (avoid duplicate user message) |
| Server shutdown | `pool.Close()` |
| More than `MaxWorkers` | evict LRU idle worker |
| `agy` upgrade without `--input-format` | one-time probe → cold fallback |

Idempotency: the user message is persisted once by `handleAgentStream`. A worker
crash surfaces an error and does **not** silently resend, so we cannot double-post
a turn.

## 8. Files to change

| File | Change |
| --- | --- |
| `internal/agent/worker.go` | new worker (spawn, stdin/stdout/stderr, per-turn parser, timeout) |
| `internal/agent/pool.go` | new pool (map, LRU, idle reap, capability probe, fallback) |
| `internal/agent/runner.go` | add `text_delta`; extract shim/spawn helpers reusable by worker |
| `internal/agent/runner_test.go` | text_delta + multi-turn parser tests |
| `internal/agent/worker_test.go` | fake-`agy` integration tests (see §9) |
| `internal/server/server.go` | hold/close pool; signal-aware shutdown |
| `internal/server/agent.go` | call pool; per-turn duration metadata |
| `cmd/placement/main.go` | SIGINT/SIGTERM → `pool.Close()` |
| `README.md` | document warm mode, `PLACEMENT_AGENT_MODE`, troubleshooting |

No DB migration. No `web/` changes (the existing `text` event handling starts
working once `text_delta` is parsed).

## 9. Test plan

Unit (no network): make the worker accept an injected binary path and a temp cwd.
- **Fake `agy` script** (test fixture): a shell/busybox program that reads NDJSON
  lines, echoes `init`, `step_update` with `text_delta`, and one `result` per
  line. Assert:
  - two turns → two results, same process (count spawns via a marker file)
  - `--conversation` forwarded only for non-`local-` ids
  - `--add-dir <uploads>` present
  - shim blocks `placement record` (exit 2) during a turn
  - closing stdin exits the worker
  - cancel/kill fails the in-flight turn and evicts the worker
  - idle TTL evicts
  - LRU eviction at `MaxWorkers`
  - cold fallback when `Enabled=false` and when the probe fails
- Parser: `text_delta` accumulation and cross-turn isolation.

Integration (manual, real agy):
- First message: ~6–9 s. Second message in the same chat: **≤ ~1 s overhead**
  (generation only). Verify with `curl` against `/api/agent/stream` or the drawer.
- Stop button kills the worker and the next message cold-starts.
- Restart `placement web` → no orphaned `agy` processes (`pgrep -f 'agy.*stream-json'`).
- Old `agy` build (if available) → cold path still works.

Acceptance:
- `go test ./...` passes.
- No orphaned `agy` after Ctrl+C.
- Second-turn latency reduced by ~5 s on this machine.
- Live tokens appear in the drawer during a turn (proves the `text_delta` fix).

## 10. Rollout

1. Land parser fix + tests first (independent, immediate UX win).
2. Land worker/pool behind `PLACEMENT_AGENT_MODE` (default `warm`).
3. Observe one placements cycle; if stable, make `warm` unconditional and keep
   `cold` as an escape hatch.
4. Optional later: pre-warm one idle worker at server start (true "standby") so
   the very first new chat also skips boot; and evaluate `agy acp` for a
   protocol-grade long-lived client.

## 11. Risks & mitigations

| Risk | Mitigation |
| --- | --- |
| `agy` output format changes | one-time `--help` probe + cold fallback; parser already tolerant |
| Orphaned worker processes | idle TTL + signal-aware `Close()` + process-group kill |
| Memory growth in long chats | per-conversation worker with idle TTL and `MaxWorkers` cap |
| Cross-turn text bleed | fresh parser state per turn + regression test |
| Lost cancellation mid-turn | cancel = kill worker; documented cold restart |
| Cumulative `duration_seconds` | measure per turn in Go for run metadata |
| Concurrent turns on one worker | serialize + 409 on bypass; UI already blocks |

## 12. Task checklist

- [ ] Add `text_delta` to `handleStep`; tests for delta accumulation + turn isolation.
- [ ] Extract shim/spawn helpers from `Run` for reuse.
- [ ] Implement `Worker` (spawn, NDJSON stdin, per-turn parser, stderr ring, timeout).
- [ ] Implement `Pool` (map, LRU, idle TTL, capability probe, cold fallback).
- [ ] Wire `Server.agentPool`; switch `handleAgentStream` to `RunTurn`.
- [ ] Per-turn `duration_seconds` / `num_turns` in run metadata.
- [ ] Signal-aware shutdown; `pool.Close()`.
- [ ] Fake-`agy` integration tests + `go test ./...`.
- [ ] README: warm mode, `PLACEMENT_AGENT_MODE`, troubleshooting.
- [ ] Manual latency check (second message ≤ ~1 s overhead).
