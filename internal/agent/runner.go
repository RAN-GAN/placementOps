// Package agent runs the Antigravity (`agy`) CLI in headless streaming mode and
// normalizes its NDJSON event stream for the web dashboard.
package agent

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

	"placement-tracker/internal/models"
)

const systemPreamble = `You are the PlacementOps placement copilot running inside the local placement-tracker repository.
Follow AGENTS.md and .agents/skills/placement/SKILL.md. Read profile.json before judging eligibility.

IMPORTANT: Draft-only mode. NEVER run ./placement record or any command that persists placements. The user must confirm recording in the UI.

For a placement notice:
1) Parse the notice (company/role/tier/CTC/eligibility/deadlines/links/rounds/source/contact).
2) Evaluate eligibility against the actual profile (degree/branch/CGPA/year/backlogs). Never invent missing facts; mark Unknown.
3) Research company + role and previously asked questions/patterns using available web tools when possible. Cite sources; label unverified/common patterns.
4) Produce a prep strategy: company snapshot, previously asked patterns (OA/tech/HR), high-yield 7-day plan, project pitch, and 30-60 min quick revision sheet.
5) Output a single fenced JSON block labeled as record_payload (exact schema for placement record) including source/contact/follow_up_date/rejection_reason/round_notes/uploaded_files_path when known. Do not execute record commands.
6) Ask the user to review/edit the payload in the dashboard and click Record.

Use concise markdown.`

// Result is the terminal payload emitted by agy.
type Result struct {
	ConversationID  string         `json:"conversation_id"`
	Status          string         `json:"status"`
	Response        string         `json:"response"`
	Error           string         `json:"error"`
	DurationSeconds float64        `json:"duration_seconds"`
	NumTurns        int            `json:"num_turns"`
	Usage           map[string]any `json:"usage,omitempty"`
	FinishedReason  string         `json:"finished_reason,omitempty"`
}

// Event is a normalized stream event consumed by the HTTP layer.
type Event struct {
	Kind           string
	ConversationID string
	StepIndex      int
	StepType       string
	State          string
	Text           string
	ToolName       string
	ToolInput      string
	ToolOutput     string
	Message        string
	Result         *Result
}

// Options controls a single agy turn.
type Options struct {
	Prompt         string
	SystemPreamble string
	ConversationID string
	Cwd            string
	Attachments    []models.UploadedFile
}

// FindBinary locates the agy executable on the host.
func FindBinary() (string, error) {
	if configured := strings.TrimSpace(os.Getenv("AGY_BIN")); configured != "" {
		if info, err := os.Stat(configured); err == nil && !info.IsDir() {
			return configured, nil
		}
		return "", fmt.Errorf("AGY_BIN points to %q but it is not executable", configured)
	}

	if configured := strings.TrimSpace(os.Getenv("AGY_PATH")); configured != "" {
		if info, err := os.Stat(configured); err == nil && !info.IsDir() {
			return configured, nil
		}
		return "", fmt.Errorf("AGY_PATH points to %q but it is not executable", configured)
	}

	if found, err := exec.LookPath("agy"); err == nil {
		return found, nil
	}

	home, err := os.UserHomeDir()
	if err == nil {
		candidates := []string{
			filepath.Join(home, ".local", "bin", "agy"),
			filepath.Join(home, "bin", "agy"),
		}
		for _, candidate := range candidates {
			if info, statErr := os.Stat(candidate); statErr == nil && !info.IsDir() {
				return candidate, nil
			}
		}
	}

	return "", fmt.Errorf("agy CLI not found in PATH or ~/.local/bin")
}

// Available reports whether the agy CLI can be executed.
func Available() bool {
	_, err := FindBinary()
	return err == nil
}

// BuildPrompt wraps the user's message with repository context and attachment
// references.
func BuildPrompt(prompt string, attachments []models.UploadedFile) string {
	return BuildPromptWithSystem(systemPreamble, prompt, attachments)
}

// BuildPromptWithSystem wraps the user's message with a custom system preamble
// (falling back to the default placement copilot preamble when empty) and
// attachment references.
func BuildPromptWithSystem(preamble, prompt string, attachments []models.UploadedFile) string {
	if strings.TrimSpace(preamble) == "" {
		preamble = systemPreamble
	}
	var b strings.Builder
	b.WriteString(strings.TrimSpace(preamble))
	b.WriteString("\n\n---\n\n")
	b.WriteString(strings.TrimSpace(prompt))

	if len(attachments) > 0 {
		b.WriteString("\n\nAttached files (saved locally; read them before answering):\n")
		for _, a := range attachments {
			fmt.Fprintf(&b, "- %s: %s", a.Name, a.Path)
			if a.Type != "" {
				fmt.Fprintf(&b, " (%s)", a.Type)
			}
			if a.Size > 0 {
				fmt.Fprintf(&b, " [%d bytes]", a.Size)
			}
			b.WriteString("\n")
		}
	}
	return b.String()
}

// Run executes agy and invokes emit for every normalized event. It returns the
// terminal result, if the CLI produced one.
func Run(ctx context.Context, opts Options, emit func(Event)) (*Result, error) {
	binary, err := FindBinary()
	if err != nil {
		return nil, err
	}
	return runWithBinary(ctx, binary, opts, emit)
}

// runWithBinary is Run with an explicit executable, used by the warm pool's
// cold fallback so a configured binary is honoured.
func runWithBinary(ctx context.Context, binary string, opts Options, emit func(Event)) (*Result, error) {
	cwd := opts.Cwd
	if cwd == "" {
		cwd, _ = os.Getwd()
	}

	args := buildArgs(opts, cwd)

	shimDir, cleanupShim, shimErr := makeRecordShim(cwd)
	if shimErr == nil {
		defer cleanupShim()
	}

	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Dir = cwd
	if shimErr != nil {
		shimDir = ""
	}
	cmd.Env = buildAgentEnv(shimDir)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("failed to open agy stdout: %w", err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return nil, fmt.Errorf("failed to open agy stderr: %w", err)
	}

	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("failed to start agy: %w", err)
	}

	var stderrText strings.Builder
	stderrDone := make(chan struct{})
	go func() {
		defer close(stderrDone)
		scanner := bufio.NewScanner(stderr)
		scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
		for scanner.Scan() {
			if stderrText.Len() < 32*1024 {
				stderrText.WriteString(scanner.Text())
				stderrText.WriteByte('\n')
			}
		}
	}()

	parser := newStreamParser(emit)
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 0, 256*1024), 16*1024*1024)
	for scanner.Scan() {
		parser.handleLine(scanner.Text())
	}
	scanErr := scanner.Err()

	<-stderrDone
	waitErr := cmd.Wait()

	if ctxErr := ctx.Err(); ctxErr != nil {
		return parser.result, ctxErr
	}

	if scanErr != nil {
		return parser.result, fmt.Errorf("failed to read agy stream: %w", scanErr)
	}

	if waitErr != nil {
		detail := strings.TrimSpace(stderrText.String())
		if parser.result != nil && parser.result.Error != "" {
			detail = parser.result.Error
		}
		if detail == "" {
			detail = waitErr.Error()
		}
		emit(Event{Kind: "error", Message: detail})
		return parser.result, fmt.Errorf("agy exited with an error: %s", detail)
	}

	if parser.result == nil {
		return nil, fmt.Errorf("agy finished without a result event")
	}
	return parser.result, nil
}

// buildAgentEnv returns the process environment for an agy invocation. When a
// record-shim directory is supplied it is prepended to PATH so a tool call to
// `placement record` is rejected during agent runs.
func buildAgentEnv(shimDir string) []string {
	env := os.Environ()
	env = append(env, "PLACEMENT_AGENT_DRAFT_ONLY=1")
	if shimDir == "" {
		return env
	}
	pathEnv := "PATH=" + shimDir + string(os.PathListSeparator) + os.Getenv("PATH")
	for i, e := range env {
		if strings.HasPrefix(e, "PATH=") {
			env[i] = pathEnv
			return env
		}
	}
	return append(env, pathEnv)
}

// IsLocalConversationID reports whether the ID was minted by the tracker (for
// example after a run failed before agy announced a session) instead of by agy.
// Passing such an ID back with --conversation would fail, so it is omitted.
func IsLocalConversationID(id string) bool {
	return strings.HasPrefix(strings.TrimSpace(id), "local-")
}

func buildArgs(opts Options, cwd string) []string {
	args := []string{
		"--output-format", "stream-json",
		"--dangerously-skip-permissions",
	}
	if opts.ConversationID != "" && !IsLocalConversationID(opts.ConversationID) {
		args = append(args, "--conversation", opts.ConversationID)
	}

	seenDirs := map[string]bool{}
	for _, a := range opts.Attachments {
		dir := filepath.Dir(a.Path)
		if !filepath.IsAbs(dir) {
			dir = filepath.Join(cwd, dir)
		}
		dir = filepath.Clean(dir)
		if !seenDirs[dir] {
			seenDirs[dir] = true
			args = append(args, "--add-dir", dir)
		}
	}

	return append(args, "--print", BuildPromptWithSystem(opts.SystemPreamble, opts.Prompt, opts.Attachments))
}

type streamParser struct {
	emit   func(Event)
	steps  map[int]string
	result *Result
}

func newStreamParser(emit func(Event)) *streamParser {
	return &streamParser{emit: emit, steps: map[int]string{}}
}

func makeRecordShim(cwd string) (string, func(), error) {
	dir, err := os.MkdirTemp("", "placement-shim-*")
	if err != nil {
		return "", func() {}, err
	}
	self, _ := os.Executable()
	// find real placement binary
	real := filepath.Join(cwd, "placement")
	if runtime.GOOS == "windows" {
		if _, err := os.Stat(real + ".exe"); err == nil {
			real = real + ".exe"
		}
	}
	if _, err := os.Stat(real); err != nil {
		if self != "" {
			real = self
		} else {
			real = "placement"
		}
	}
	cleanup := func() { _ = os.RemoveAll(dir) }

	if runtime.GOOS == "windows" {
		// Windows: .cmd shim (works via PATHEXT/cmd.exe resolution)
		cmdScript := fmt.Sprintf("@echo off\r\nif /I \"%%1\"==\"record\" (\r\n  echo ERROR: direct recording is disabled during agent runs. Return a JSON record_payload draft for user confirmation in the UI. 1>&2\r\n  exit /b 2\r\n)\r\n\"%s\" %%*\r\n", real)
		if err := os.WriteFile(filepath.Join(dir, "placement.cmd"), []byte(cmdScript), 0644); err != nil {
			os.RemoveAll(dir)
			return "", func() {}, err
		}
		// also a no-ext copy for callers that resolve without extension
		psScript := fmt.Sprintf("#!/bin/sh\nif [ \"$1\" = \"record\" ]; then echo 'ERROR: direct recording is disabled during agent runs. Return a JSON record_payload draft for user confirmation in the UI.' >&2; exit 2; fi; exec '%s' \"$@\"\n", real)
		_ = os.WriteFile(filepath.Join(dir, "placement"), []byte(psScript), 0644)
		return dir, cleanup, nil
	}

	script := fmt.Sprintf("#!/bin/sh\nif [ \"$1\" = \"record\" ]; then\n  echo 'ERROR: direct recording is disabled during agent runs. Return a JSON record_payload draft for user confirmation in the UI.' >&2\n  exit 2\nfi\nexec %q \"$@\"\n", real)
	if err := os.WriteFile(filepath.Join(dir, "placement"), []byte(script), 0755); err != nil {
		os.RemoveAll(dir)
		return "", func() {}, err
	}
	return dir, cleanup, nil
}

func (p *streamParser) handleLine(line string) {
	line = strings.TrimSpace(line)
	if line == "" {
		return
	}
	if strings.HasPrefix(line, "AGY_ERROR:") || strings.HasPrefix(line, "AGY_ERROR ") {
		p.emit(Event{Kind: "error", Message: strings.TrimSpace(strings.TrimPrefix(line, "AGY_ERROR:"))})
		return
	}
	if !strings.HasPrefix(line, "{") {
		// Non-JSON diagnostics are not part of the stable stream contract.
		return
	}

	var envelope map[string]any
	if err := json.Unmarshal([]byte(line), &envelope); err != nil {
		p.emit(Event{Kind: "error", Message: "could not parse agy event: " + err.Error()})
		return
	}

	eventName := firstString(envelope, "event", "type")
	switch eventName {
	case "init":
		id := firstString(envelope, "conversation_id")
		if init, ok := envelope["init"].(map[string]any); ok {
			if id == "" {
				id = firstString(init, "conversation_id")
			}
		}
		p.emit(Event{Kind: "init", ConversationID: id})

	case "step_update":
		step, _ := envelope["step_update"].(map[string]any)
		if step == nil {
			step = envelope
		}
		p.handleStep(step)

	case "result":
		resultPayload, _ := envelope["result"].(map[string]any)
		if resultPayload == nil {
			resultPayload = envelope
		}
		p.result = parseResult(resultPayload)
		p.emit(Event{Kind: "result", ConversationID: p.result.ConversationID, Result: p.result})

	case "error", "error_message":
		message := firstString(envelope, "message", "error", "detail")
		p.emit(Event{Kind: "error", Message: message})

	case "text_delta", "assistant_delta", "message_delta", "delta":
		text := firstString(envelope, "text", "delta", "content", "message")
		if text != "" {
			p.handleText(0, "", "", text)
		}

	default:
		// Some agy builds emit assistant text without a wrapping event key.
		if text := firstString(envelope, "step_text", "text", "content"); text != "" {
			idx := intValue(envelope["step_index"])
			p.handleText(idx, eventName, firstString(envelope, "state"), text)
		}
	}
}

func (p *streamParser) handleStep(step map[string]any) {
	conversationID := firstString(step, "conversation_id")
	stepIndex := intValue(step["step_index"])
	state := firstString(step, "state", "status")
	stepType := firstString(step, "step_type")
	typeName := firstString(step, "type_name")
	stateType := firstString(step, "type")

	toolName := firstString(step, "tool_name")
	toolInput := ""
	toolOutput := ""

	if info, ok := step["tool_info"].(map[string]any); ok {
		if toolName == "" {
			toolName = firstString(info, "tool_name", "name")
		}
		toolInput = stringify(firstPresent(info, "parameters", "input", "arguments", "args"))
		toolOutput = stringify(firstPresent(info, "output", "result", "output_text", "response"))
	}

	if toolName == "" && typeName != "" && !isAssistantType(strings.ToLower(typeName)) {
		toolName = typeName
	}

	// agy emits streaming text as a delta nested under step_update (text_delta).
	// Older builds used step_text/text, so accept every shape.
	text := firstString(step, "step_text", "text", "text_delta", "delta", "content", "message", "response")
	if text == "" {
		if data, ok := step["data"].(map[string]any); ok {
			text = firstString(data, "step_text", "text", "delta", "content", "message", "response")
		}
	}

	classification := strings.ToLower(strings.Join([]string{stepType, typeName, stateType}, " "))

	// The prompt and internal reasoning are not assistant output.
	if strings.Contains(classification, "user_input") || strings.Contains(classification, "user_message") ||
		strings.Contains(classification, "thinking") {
		return
	}

	if strings.Contains(classification, "error") {
		if text != "" {
			p.emit(Event{Kind: "error", Message: text})
		}
		return
	}

	isTool := strings.Contains(classification, "tool") || strings.Contains(classification, "command") ||
		strings.Contains(classification, "function_call") || (toolName != "" && text == "")

	if isTool {
		if toolOutput == "" {
			toolOutput = text
		}
		p.emit(Event{
			Kind:           "tool",
			ConversationID: conversationID,
			StepIndex:      stepIndex,
			StepType:       stepType,
			State:          state,
			ToolName:       toolName,
			ToolInput:      toolInput,
			ToolOutput:     toolOutput,
		})
		return
	}

	if text != "" {
		p.handleText(stepIndex, stepType, state, text)
	}
}

func (p *streamParser) handleText(stepIndex int, stepType, state, text string) {
	if text == "" {
		return
	}

	previous := p.steps[stepIndex]
	switch {
	case previous == "":
		p.steps[stepIndex] = text
	case strings.HasPrefix(text, previous):
		// The stream re-sent the full accumulated step text.
		p.steps[stepIndex] = text
	case strings.HasPrefix(previous, text):
		// A stale/duplicate prefix; keep the richer text.
	default:
		// The stream sent a delta.
		p.steps[stepIndex] = previous + text
	}

	p.emit(Event{
		Kind:      "text",
		StepIndex: stepIndex,
		StepType:  stepType,
		State:     state,
		Text:      p.steps[stepIndex],
	})
}

func parseResult(payload map[string]any) *Result {
	return &Result{
		ConversationID:  firstString(payload, "conversation_id"),
		Status:          firstString(payload, "status"),
		Response:        firstString(payload, "response"),
		Error:           firstString(payload, "error"),
		DurationSeconds: floatValue(payload["duration_seconds"]),
		NumTurns:        intValue(payload["num_turns"]),
		Usage:           mapValue(payload["usage"]),
		FinishedReason:  firstString(payload, "finished_reason"),
	}
}

func isAssistantType(value string) bool {
	return strings.Contains(value, "assistant") || strings.Contains(value, "response") ||
		strings.Contains(value, "message") || strings.Contains(value, "text")
}

func firstString(obj map[string]any, keys ...string) string {
	for _, key := range keys {
		if value, ok := obj[key]; ok {
			if text, ok := value.(string); ok && text != "" {
				return text
			}
		}
	}
	return ""
}

func firstPresent(obj map[string]any, keys ...string) any {
	for _, key := range keys {
		if value, ok := obj[key]; ok && value != nil {
			return value
		}
	}
	return nil
}

func stringify(value any) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case json.Number:
		return typed.String()
	case float64:
		return strconv.FormatFloat(typed, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(typed)
	default:
		encoded, err := json.Marshal(typed)
		if err != nil {
			return fmt.Sprint(typed)
		}
		return string(encoded)
	}
}

func intValue(value any) int {
	switch typed := value.(type) {
	case int:
		return typed
	case int64:
		return int(typed)
	case float64:
		return int(typed)
	case json.Number:
		n, _ := typed.Int64()
		return int(n)
	case string:
		n, _ := strconv.Atoi(typed)
		return n
	default:
		return 0
	}
}

func floatValue(value any) float64 {
	switch typed := value.(type) {
	case float64:
		return typed
	case int:
		return float64(typed)
	case json.Number:
		f, _ := typed.Float64()
		return f
	case string:
		f, _ := strconv.ParseFloat(typed, 64)
		return f
	default:
		return 0
	}
}

func mapValue(value any) map[string]any {
	if mapped, ok := value.(map[string]any); ok {
		return mapped
	}
	return nil
}
