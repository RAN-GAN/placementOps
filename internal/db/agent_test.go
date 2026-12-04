package db_test

import (
	"os"
	"path/filepath"
	"testing"

	"placement-tracker/internal/db"
	"placement-tracker/internal/models"
)

func TestRepository_AgentConversationLifecycle(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "placement-agent-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	database, err := db.Open(filepath.Join(tempDir, "test.db"))
	if err != nil {
		t.Fatalf("failed to open database: %v", err)
	}
	defer database.Close()

	repo := db.NewRepository(database, tempDir)

	conversation, err := repo.EnsureAgentConversation("conv-1", "Evaluate Amazon SDE")
	if err != nil {
		t.Fatalf("failed to create conversation: %v", err)
	}
	if conversation.Title != "Evaluate Amazon SDE" {
		t.Errorf("expected title to be set, got %q", conversation.Title)
	}

	// Ensuring the same conversation again must not duplicate or retitle it.
	if _, err := repo.EnsureAgentConversation("conv-1", "ignored title"); err != nil {
		t.Fatalf("failed to ensure existing conversation: %v", err)
	}

	if _, err := repo.AppendAgentMessage(&models.AgentMessage{
		ConversationID: "conv-1",
		Role:           "user",
		Content:        "Evaluate this notice",
		Attachments: []models.UploadedFile{
			{Name: "jd.pdf", Path: "data/uploads/1_jd.pdf", Size: 2048, Type: "application/pdf"},
		},
	}); err != nil {
		t.Fatalf("failed to append user message: %v", err)
	}

	if _, err := repo.AppendAgentMessage(&models.AgentMessage{
		ConversationID: "conv-1",
		Role:           "tool",
		Content:        "run_command",
		ToolName:       "run_command",
		ToolInput:      `{"command":"./placement record --json {}"}`,
		ToolOutput:     `{"status":"recorded"}`,
	}); err != nil {
		t.Fatalf("failed to append tool message: %v", err)
	}

	if _, err := repo.AppendAgentMessage(&models.AgentMessage{
		ConversationID: "conv-1",
		Role:           "assistant",
		Content:        "Recorded as report 005.",
	}); err != nil {
		t.Fatalf("failed to append assistant message: %v", err)
	}

	messages, err := repo.ListAgentMessages("conv-1")
	if err != nil {
		t.Fatalf("failed to list messages: %v", err)
	}
	if len(messages) != 3 {
		t.Fatalf("expected 3 messages, got %d", len(messages))
	}
	if messages[0].Role != "user" || len(messages[0].Attachments) != 1 {
		t.Errorf("user message did not round-trip attachments: %+v", messages[0])
	}
	if messages[1].Role != "tool" || messages[1].ToolName != "run_command" {
		t.Errorf("tool message did not round-trip: %+v", messages[1])
	}

	conversation, err = repo.GetAgentConversation("conv-1")
	if err != nil {
		t.Fatalf("failed to get conversation: %v", err)
	}
	if conversation.Title != "Evaluate Amazon SDE" {
		t.Errorf("expected original title to survive, got %q", conversation.Title)
	}
	if conversation.MessageCount != 3 {
		t.Errorf("expected message_count 3, got %d", conversation.MessageCount)
	}

	list, err := repo.ListAgentConversations(10)
	if err != nil {
		t.Fatalf("failed to list conversations: %v", err)
	}
	if len(list) != 1 || list[0].ID != "conv-1" {
		t.Fatalf("unexpected conversation list: %+v", list)
	}

	if err := repo.DeleteAgentConversation("conv-1"); err != nil {
		t.Fatalf("failed to delete conversation: %v", err)
	}

	var remaining int
	if err := database.QueryRow(`SELECT COUNT(*) FROM agent_messages WHERE conversation_id = ?`, "conv-1").Scan(&remaining); err != nil {
		t.Fatalf("failed to count messages: %v", err)
	}
	if remaining != 0 {
		t.Errorf("expected cascade delete to remove messages, %d remain", remaining)
	}

	if _, err := repo.GetAgentConversation("conv-1"); err == nil {
		t.Error("expected deleted conversation lookup to fail")
	}
}
