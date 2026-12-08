package agent

import (
	"path/filepath"
	"strings"
	"testing"

	"placement-tracker/internal/models"
)

func TestStreamParserAccumulatesTextAndTools(t *testing.T) {
	var events []Event
	parser := newStreamParser(func(event Event) { events = append(events, event) })

	lines := []string{
		`{"event":"init","conversation_id":"conv-1"}`,
		`{"event":"step_update","step_update":{"conversation_id":"conv-1","step_index":0,"state":"DONE","step_type":"user_input","step_text":"hello"}}`,
		`{"event":"step_update","step_update":{"conversation_id":"conv-1","step_index":1,"state":"RUNNING","step_type":"assistant_response","step_text":"Hello"}}`,
		`{"event":"step_update","step_update":{"conversation_id":"conv-1","step_index":1,"state":"DONE","step_type":"assistant_response","step_text":"Hello world"}}`,
		`{"event":"step_update","step_update":{"conversation_id":"conv-1","step_index":2,"state":"DONE","step_type":"tool","tool_name":"run_command","tool_info":{"parameters":{"command":"./placement record"},"output":"ok"}}}`,
		`{"event":"result","result":{"conversation_id":"conv-1","status":"SUCCESS","response":"Hello world","num_turns":1}}`,
	}
	for _, line := range lines {
		parser.handleLine(line)
	}

	if parser.result == nil || parser.result.Status != "SUCCESS" {
		t.Fatalf("expected a successful result, got %#v", parser.result)
	}

	var texts []string
	var tools []Event
	for _, event := range events {
		switch event.Kind {
		case "text":
			texts = append(texts, event.Text)
		case "tool":
			tools = append(tools, event)
		}
	}

	if len(texts) != 2 {
		t.Fatalf("expected 2 text events, got %d (%v)", len(texts), texts)
	}
	if texts[0] != "Hello" || texts[1] != "Hello world" {
		t.Fatalf("unexpected text accumulation: %v", texts)
	}
	if len(tools) != 1 {
		t.Fatalf("expected 1 tool event, got %d", len(tools))
	}
	if tools[0].ToolName != "run_command" {
		t.Fatalf("unexpected tool name: %q", tools[0].ToolName)
	}
	if !strings.Contains(tools[0].ToolInput, "placement record") {
		t.Fatalf("unexpected tool input: %q", tools[0].ToolInput)
	}
	if tools[0].ToolOutput != "ok" {
		t.Fatalf("unexpected tool output: %q", tools[0].ToolOutput)
	}
}

func TestStreamParserAccumulatesTextDelta(t *testing.T) {
	var events []Event
	parser := newStreamParser(func(event Event) { events = append(events, event) })

	lines := []string{
		`{"event":"init","conversation_id":"conv-1"}`,
		`{"event":"step_update","step_update":{"conversation_id":"conv-1","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"hello"}}`,
		`{"event":"step_update","step_update":{"conversation_id":"conv-1","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":" there"}}`,
		`{"event":"step_update","step_update":{"conversation_id":"conv-1","step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"\n"}}`,
		`{"event":"result","result":{"conversation_id":"conv-1","status":"SUCCESS","response":"hello there\n"}}`,
	}
	for _, line := range lines {
		parser.handleLine(line)
	}

	var texts []string
	for _, event := range events {
		if event.Kind == "text" {
			texts = append(texts, event.Text)
		}
	}
	if len(texts) != 3 {
		t.Fatalf("expected 3 text events, got %d (%v)", len(texts), texts)
	}
	if texts[0] != "hello" || texts[1] != "hello there" || texts[2] != "hello there\n" {
		t.Fatalf("unexpected text_delta accumulation: %v", texts)
	}
}

func TestStreamParserHandlesToolTextAsOutput(t *testing.T) {
	var events []Event
	parser := newStreamParser(func(event Event) { events = append(events, event) })

	parser.handleLine(`{"event":"step_update","step_update":{"step_index":3,"state":"DONE","step_type":"tool_result","step_text":"command output"}}`)

	if len(events) != 1 || events[0].Kind != "tool" {
		t.Fatalf("expected one tool event, got %#v", events)
	}
	if events[0].ToolOutput != "command output" {
		t.Fatalf("expected tool text to become output, got %q", events[0].ToolOutput)
	}
}

func TestBuildArgsPassesAgyConversationButNotLocalIDs(t *testing.T) {
	withAgyID := strings.Join(buildArgs(Options{Prompt: "hi", ConversationID: "agy-conv-1"}, "/repo"), " ")
	if !strings.Contains(withAgyID, "--conversation agy-conv-1") {
		t.Fatalf("expected agy conversation id to be forwarded: %s", withAgyID)
	}

	withLocalID := strings.Join(buildArgs(Options{Prompt: "hi", ConversationID: "local-1234"}, "/repo"), " ")
	if strings.Contains(withLocalID, "--conversation") {
		t.Fatalf("local conversation ids must not be forwarded to agy: %s", withLocalID)
	}
	if !IsLocalConversationID("local-1234") || IsLocalConversationID("agy-conv-1") {
		t.Fatal("IsLocalConversationID misclassified conversation ids")
	}
}

func TestBuildArgsAddsAttachmentDirs(t *testing.T) {
	args := strings.Join(buildArgs(Options{
		Prompt: "review",
		Attachments: []models.UploadedFile{
			{Name: "a.pdf", Path: "data/uploads/a.pdf"},
			{Name: "b.pdf", Path: "data/uploads/b.pdf"},
		},
	}, "/repo"), " ")

	if strings.Count(args, "--add-dir") != 1 {
		t.Fatalf("expected a single deduplicated --add-dir, got: %s", args)
	}
	if !strings.Contains(args, filepath.Join("/repo", "data", "uploads")) {
		t.Fatalf("expected absolute attachment directory, got: %s", args)
	}
}

func TestBuildPromptIncludesAttachments(t *testing.T) {
	prompt := BuildPrompt("Evaluate this", []models.UploadedFile{
		{Name: "notice.pdf", Path: "data/uploads/notice.pdf", Size: 42, Type: "application/pdf"},
	})

	if !strings.Contains(prompt, "profile.json") {
		t.Fatalf("expected repository preamble in prompt: %s", prompt)
	}
	if !strings.Contains(prompt, "notice.pdf") || !strings.Contains(prompt, "data/uploads/notice.pdf") {
		t.Fatalf("expected attachment reference in prompt: %s", prompt)
	}
	if !strings.Contains(prompt, "42 bytes") {
		t.Fatalf("expected attachment size in prompt: %s", prompt)
	}
}

func TestBuildPromptWithCustomSystemPreamble(t *testing.T) {
	prompt := BuildPromptWithSystem("Parse resume only.", "Extract JSON", []models.UploadedFile{
		{Name: "resume.pdf", Path: "data/uploads/resumes/resume.pdf", Size: 100},
	})

	if !strings.HasPrefix(prompt, "Parse resume only.") {
		t.Fatalf("expected custom system preamble, got: %s", prompt)
	}
	if strings.Contains(prompt, "placement-tracker repository") {
		t.Fatalf("custom preamble should not include default placement copilot preamble: %s", prompt)
	}
	if !strings.Contains(prompt, "data/uploads/resumes/resume.pdf") {
		t.Fatalf("expected attachment path in prompt: %s", prompt)
	}
}
