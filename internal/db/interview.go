package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

const mockInterviewCols = `
	id, placement_id, company_name, role, interview_focus,
	status, end_reason, started_at, ended_at, duration_seconds,
	transcript_json, raw_log, feedback_status, overall_score,
	verdict, feedback_markdown, created_at, updated_at
`

func scanMockInterview(s rowScanner) (*models.MockInterview, error) {
	var m models.MockInterview
	var placementID sql.NullInt64
	var endedAt sql.NullTime
	var transcriptJSON string

	err := s.Scan(
		&m.ID, &placementID, &m.CompanyName, &m.Role, &m.InterviewFocus,
		&m.Status, &m.EndReason, &m.StartedAt, &endedAt, &m.DurationSeconds,
		&transcriptJSON, &m.RawLog, &m.FeedbackStatus, &m.OverallScore,
		&m.Verdict, &m.FeedbackMarkdown, &m.CreatedAt, &m.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if placementID.Valid {
		v := placementID.Int64
		m.PlacementID = &v
	}
	if endedAt.Valid {
		t := endedAt.Time
		m.EndedAt = &t
	}
	if strings.TrimSpace(transcriptJSON) != "" {
		_ = json.Unmarshal([]byte(transcriptJSON), &m.Transcript)
	}
	if m.Transcript == nil {
		m.Transcript = []models.InterviewTurn{}
	}
	return &m, nil
}

// CreateMockInterview inserts a new mock interview session record.
func (r *Repository) CreateMockInterview(m *models.MockInterview) error {
	if m == nil || strings.TrimSpace(m.ID) == "" {
		return fmt.Errorf("mock interview id is required")
	}
	if m.StartedAt.IsZero() {
		m.StartedAt = time.Now().UTC()
	}
	if strings.TrimSpace(m.Status) == "" {
		m.Status = "starting"
	}
	if strings.TrimSpace(m.FeedbackStatus) == "" {
		m.FeedbackStatus = "pending"
	}
	transcriptBytes, _ := json.Marshal(m.Transcript)
	if len(transcriptBytes) == 0 || string(transcriptBytes) == "null" {
		transcriptBytes = []byte("[]")
	}

	var pid any
	if m.PlacementID != nil && *m.PlacementID > 0 {
		pid = *m.PlacementID
	}

	_, err := r.db.Exec(`
		INSERT INTO mock_interviews (
			id, placement_id, company_name, role, interview_focus,
			status, end_reason, started_at, duration_seconds,
			transcript_json, raw_log, feedback_status, overall_score,
			verdict, feedback_markdown
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		m.ID, pid, m.CompanyName, m.Role, m.InterviewFocus,
		m.Status, m.EndReason, m.StartedAt, m.DurationSeconds,
		string(transcriptBytes), m.RawLog, m.FeedbackStatus, m.OverallScore,
		m.Verdict, m.FeedbackMarkdown,
	)
	if err != nil {
		return fmt.Errorf("failed to create mock interview: %w", err)
	}
	return nil
}

// UpdateMockInterviewSession updates lifecycle status, transcript, and end metadata.
func (r *Repository) UpdateMockInterviewSession(id, status, endReason string, endedAt *time.Time, durationSec int, transcript []models.InterviewTurn, rawLog string) error {
	transcriptBytes, _ := json.Marshal(transcript)
	if len(transcriptBytes) == 0 || string(transcriptBytes) == "null" {
		transcriptBytes = []byte("[]")
	}
	_, err := r.db.Exec(`
		UPDATE mock_interviews
		SET status = ?, end_reason = ?, ended_at = ?, duration_seconds = ?,
			transcript_json = ?, raw_log = ?, updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`,
		status, endReason, endedAt, durationSec, string(transcriptBytes), rawLog, id,
	)
	if err != nil {
		return fmt.Errorf("failed to update mock interview session: %w", err)
	}
	return nil
}

// UpdateMockInterviewFeedback persists evaluation status, score, verdict, and markdown feedback.
func (r *Repository) UpdateMockInterviewFeedback(id, feedbackStatus string, overallScore int, verdict, markdown string) error {
	_, err := r.db.Exec(`
		UPDATE mock_interviews
		SET feedback_status = ?, overall_score = ?, verdict = ?, feedback_markdown = ?, updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`,
		feedbackStatus, overallScore, verdict, markdown, id,
	)
	if err != nil {
		return fmt.Errorf("failed to update mock interview feedback: %w", err)
	}
	return nil
}

// GetMockInterview retrieves a mock interview record by ID.
func (r *Repository) GetMockInterview(id string) (*models.MockInterview, error) {
	row := r.db.QueryRow("SELECT "+mockInterviewCols+" FROM mock_interviews WHERE id = ?", id)
	return scanMockInterview(row)
}

// ListMockInterviews returns recent mock interviews, optionally filtered by placement_id.
func (r *Repository) ListMockInterviews(placementID *int64, limit int) ([]models.MockInterview, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	query := "SELECT " + mockInterviewCols + " FROM mock_interviews"
	var args []any
	if placementID != nil && *placementID > 0 {
		query += " WHERE placement_id = ?"
		args = append(args, *placementID)
	}
	query += " ORDER BY started_at DESC, created_at DESC LIMIT ?"
	args = append(args, limit)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to list mock interviews: %w", err)
	}
	defer rows.Close()

	out := make([]models.MockInterview, 0)
	for rows.Next() {
		item, scanErr := scanMockInterview(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("failed to scan mock interview: %w", scanErr)
		}
		out = append(out, *item)
	}
	return out, rows.Err()
}

// DeleteMockInterview removes a mock interview record by ID.
func (r *Repository) DeleteMockInterview(id string) error {
	res, err := r.db.Exec("DELETE FROM mock_interviews WHERE id = ?", id)
	if err != nil {
		return fmt.Errorf("failed to delete mock interview: %w", err)
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}
