package models

import "time"

// UploadedFile describes a document saved under data/uploads and referenced by
// a chat message or a placement record.
type UploadedFile struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Size int64  `json:"size"`
	Type string `json:"type"`
}

// AgentConversation is a persisted agy chat session.
type AgentConversation struct {
	ID           string    `json:"id"`
	Title        string    `json:"title"`
	MessageCount int       `json:"message_count"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

// AgentMessage is one turn in a persisted agy conversation. Tool executions
// are stored as their own rows so the transcript can be replayed faithfully.
type AgentMessage struct {
	ID             int64          `json:"id"`
	ConversationID string         `json:"conversation_id"`
	Role           string         `json:"role"` // user, assistant, tool, system
	Content        string         `json:"content"`
	ToolName       string         `json:"tool_name,omitempty"`
	ToolInput      string         `json:"tool_input,omitempty"`
	ToolOutput     string         `json:"tool_output,omitempty"`
	Attachments    []UploadedFile `json:"attachments,omitempty"`
	CreatedAt      time.Time      `json:"created_at"`
}
