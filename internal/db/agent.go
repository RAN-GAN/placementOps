package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

// EnsureAgentConversation creates the conversation row when it does not exist
// and refreshes its updated_at timestamp. The title is only filled in when the
// conversation is still untitled.
func (r *Repository) EnsureAgentConversation(id, title string) (*models.AgentConversation, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil, fmt.Errorf("conversation id is required")
	}

	if _, err := r.db.Exec(
		`INSERT INTO agent_conversations (id, title) VALUES (?, ?) ON CONFLICT(id) DO NOTHING`,
		id, title,
	); err != nil {
		return nil, fmt.Errorf("failed to create conversation: %w", err)
	}

	if title != "" {
		if _, err := r.db.Exec(
			`UPDATE agent_conversations SET title = ? WHERE id = ? AND (title IS NULL OR title = '')`,
			title, id,
		); err != nil {
			return nil, fmt.Errorf("failed to title conversation: %w", err)
		}
	}

	if _, err := r.db.Exec(`UPDATE agent_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`, id); err != nil {
		return nil, fmt.Errorf("failed to touch conversation: %w", err)
	}

	return r.GetAgentConversation(id)
}

func (r *Repository) GetAgentConversation(id string) (*models.AgentConversation, error) {
	var c models.AgentConversation
	err := r.db.QueryRow(`
		SELECT c.id, c.title, c.created_at, c.updated_at,
			(SELECT COUNT(*) FROM agent_messages m WHERE m.conversation_id = c.id)
		FROM agent_conversations c WHERE c.id = ?`, id).
		Scan(&c.ID, &c.Title, &c.CreatedAt, &c.UpdatedAt, &c.MessageCount)
	if err != nil {
		return nil, err
	}
	return &c, nil
}

func (r *Repository) ListAgentConversations(limit int) ([]models.AgentConversation, error) {
	if limit <= 0 || limit > 200 {
		limit = 30
	}
	rows, err := r.db.Query(`
		SELECT c.id, c.title, c.created_at, c.updated_at,
			(SELECT COUNT(*) FROM agent_messages m WHERE m.conversation_id = c.id)
		FROM agent_conversations c
		ORDER BY c.updated_at DESC
		LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	conversations := make([]models.AgentConversation, 0)
	for rows.Next() {
		var c models.AgentConversation
		if err := rows.Scan(&c.ID, &c.Title, &c.CreatedAt, &c.UpdatedAt, &c.MessageCount); err != nil {
			return nil, err
		}
		conversations = append(conversations, c)
	}
	return conversations, rows.Err()
}

func (r *Repository) AppendAgentMessage(msg *models.AgentMessage) (*models.AgentMessage, error) {
	if strings.TrimSpace(msg.ConversationID) == "" {
		return nil, fmt.Errorf("conversation id is required")
	}
	if strings.TrimSpace(msg.Role) == "" {
		return nil, fmt.Errorf("message role is required")
	}

	attachments := []byte("[]")
	if len(msg.Attachments) > 0 {
		encoded, err := json.Marshal(msg.Attachments)
		if err != nil {
			return nil, fmt.Errorf("failed to encode attachments: %w", err)
		}
		attachments = encoded
	}

	res, err := r.db.Exec(`
		INSERT INTO agent_messages
			(conversation_id, role, content, tool_name, tool_input, tool_output, attachments)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		msg.ConversationID, msg.Role, msg.Content, msg.ToolName, msg.ToolInput, msg.ToolOutput, string(attachments),
	)
	if err != nil {
		return nil, fmt.Errorf("failed to append message: %w", err)
	}

	id, err := res.LastInsertId()
	if err != nil {
		return nil, fmt.Errorf("failed to read message id: %w", err)
	}
	msg.ID = id
	if msg.CreatedAt.IsZero() {
		msg.CreatedAt = time.Now().UTC()
	}

	if _, err := r.db.Exec(`UPDATE agent_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`, msg.ConversationID); err != nil {
		return nil, fmt.Errorf("failed to touch conversation: %w", err)
	}
	return msg, nil
}

func (r *Repository) ListAgentMessages(conversationID string) ([]models.AgentMessage, error) {
	rows, err := r.db.Query(`
		SELECT id, conversation_id, role, content, tool_name, tool_input, tool_output, attachments, created_at
		FROM agent_messages
		WHERE conversation_id = ?
		ORDER BY id ASC`, conversationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	messages := make([]models.AgentMessage, 0)
	for rows.Next() {
		var m models.AgentMessage
		var attachments string
		if err := rows.Scan(
			&m.ID, &m.ConversationID, &m.Role, &m.Content,
			&m.ToolName, &m.ToolInput, &m.ToolOutput, &attachments, &m.CreatedAt,
		); err != nil {
			return nil, err
		}
		if attachments != "" {
			_ = json.Unmarshal([]byte(attachments), &m.Attachments)
		}
		if m.Attachments == nil {
			m.Attachments = []models.UploadedFile{}
		}
		messages = append(messages, m)
	}
	return messages, rows.Err()
}

func (r *Repository) DeleteAgentConversation(id string) error {
	res, err := r.db.Exec(`DELETE FROM agent_conversations WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *Repository) CreateAgentRun(conversationID, prompt string, attachments []models.UploadedFile) (int64, error) {
	attJSON, _ := json.Marshal(attachments)
	if len(attachments) == 0 { attJSON = []byte("[]") }
	res, err := r.db.Exec(`INSERT INTO agent_runs (conversation_id, prompt, attachments, status) VALUES (?, ?, ?, 'running')`, conversationID, prompt, string(attJSON))
	if err != nil { return 0, err }
	return res.LastInsertId()
}

func (r *Repository) FinishAgentRun(id int64, status, errMsg, response, resultJSON string) error {
	_, err := r.db.Exec(`UPDATE agent_runs SET status=?, error=?, response=?, result_json=?, finished_at=CURRENT_TIMESTAMP WHERE id=?`, status, errMsg, response, resultJSON, id)
	return err
}
