package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"

	"placement-tracker/internal/models"
)

const practiceCols = `
	id, module_id, activity_type, mode, placement_id, voice_session_id, conversation_id,
	topic, brief_json, prompt_context, difficulty, tone, status, duration_seconds,
	turns_json, metrics_json, submission_text, feedback_status,
	overall_score, subscores_json, verdict, feedback_markdown, improved_draft,
	created_at, updated_at
`

func scanPracticeSession(s rowScanner) (*models.PracticeSession, error) {
	var p models.PracticeSession
	var moduleID string
	var placementID sql.NullInt64
	var turnsJSON, metricsJSON, subscoresJSON, briefJSON string

	err := s.Scan(
		&p.ID, &moduleID, &p.ActivityType, &p.Mode, &placementID, &p.VoiceSessionID, &p.ConversationID,
		&p.Topic, &briefJSON, &p.PromptContext, &p.Difficulty, &p.Tone, &p.Status, &p.DurationSeconds,
		&turnsJSON, &metricsJSON, &p.SubmissionText, &p.FeedbackStatus,
		&p.OverallScore, &subscoresJSON, &p.Verdict, &p.FeedbackMarkdown, &p.ImprovedDraft,
		&p.CreatedAt, &p.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	p.ModuleID = models.PracticeModuleID(moduleID)
	if placementID.Valid {
		v := placementID.Int64
		p.PlacementID = &v
	}
	if strings.TrimSpace(briefJSON) != "" && strings.TrimSpace(briefJSON) != "{}" {
		var br models.PracticeBrief
		if json.Unmarshal([]byte(briefJSON), &br) == nil && (strings.TrimSpace(br.Title) != "" || strings.TrimSpace(br.Setting) != "") {
			p.Brief = &br
		}
	}
	if strings.TrimSpace(turnsJSON) != "" {
		_ = json.Unmarshal([]byte(turnsJSON), &p.Turns)
	}
	if p.Turns == nil {
		p.Turns = []models.PracticeTurn{}
	}
	if strings.TrimSpace(metricsJSON) != "" {
		var m models.TranscriptMetrics
		if json.Unmarshal([]byte(metricsJSON), &m) == nil {
			p.Metrics = &m
		}
	}
	if strings.TrimSpace(subscoresJSON) != "" {
		_ = json.Unmarshal([]byte(subscoresJSON), &p.Subscores)
	}
	if p.Subscores == nil {
		p.Subscores = []models.PracticeSubscore{}
	}
	return &p, nil
}

// CreatePracticeSession inserts a new soft-skills practice session.
func (r *Repository) CreatePracticeSession(p *models.PracticeSession) error {
	if p == nil || strings.TrimSpace(p.ID) == "" {
		return fmt.Errorf("practice session id is required")
	}
	if strings.TrimSpace(string(p.ModuleID)) == "" {
		return fmt.Errorf("module_id is required")
	}
	if strings.TrimSpace(p.Status) == "" {
		p.Status = "active"
	}
	if strings.TrimSpace(p.FeedbackStatus) == "" {
		p.FeedbackStatus = "pending"
	}
	if strings.TrimSpace(p.Difficulty) == "" {
		p.Difficulty = "standard"
	}

	turnsBytes, _ := json.Marshal(p.Turns)
	if len(turnsBytes) == 0 || string(turnsBytes) == "null" {
		turnsBytes = []byte("[]")
	}
	subBytes, _ := json.Marshal(p.Subscores)
	if len(subBytes) == 0 || string(subBytes) == "null" {
		subBytes = []byte("[]")
	}
	metricsStr := ""
	if p.Metrics != nil {
		if b, err := json.Marshal(p.Metrics); err == nil {
			metricsStr = string(b)
		}
	}

	briefStr := "{}"
	if p.Brief != nil {
		if b, err := json.Marshal(p.Brief); err == nil && len(b) > 0 {
			briefStr = string(b)
		}
	}

	var pid any
	if p.PlacementID != nil && *p.PlacementID > 0 {
		pid = *p.PlacementID
	}

	_, err := r.db.Exec(`
		INSERT INTO practice_sessions (
			id, module_id, activity_type, mode, placement_id, voice_session_id, conversation_id,
			topic, brief_json, prompt_context, difficulty, tone, status, duration_seconds,
			turns_json, metrics_json, submission_text, feedback_status,
			overall_score, subscores_json, verdict, feedback_markdown, improved_draft
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		p.ID, string(p.ModuleID), p.ActivityType, p.Mode, pid, p.VoiceSessionID, p.ConversationID,
		p.Topic, briefStr, p.PromptContext, p.Difficulty, p.Tone, p.Status, p.DurationSeconds,
		string(turnsBytes), metricsStr, p.SubmissionText, p.FeedbackStatus,
		p.OverallScore, string(subBytes), p.Verdict, p.FeedbackMarkdown, p.ImprovedDraft,
	)
	if err != nil {
		return fmt.Errorf("failed to create practice session: %w", err)
	}
	return nil
}

// UpdatePracticeSessionTurns updates status, duration, turns, and transcript metrics.
func (r *Repository) UpdatePracticeSessionTurns(id, status string, durationSec int, turns []models.PracticeTurn, metrics *models.TranscriptMetrics) error {
	turnsBytes, _ := json.Marshal(turns)
	if len(turnsBytes) == 0 || string(turnsBytes) == "null" {
		turnsBytes = []byte("[]")
	}
	metricsStr := ""
	if metrics != nil {
		if b, err := json.Marshal(metrics); err == nil {
			metricsStr = string(b)
		}
	}
	_, err := r.db.Exec(`
		UPDATE practice_sessions
		SET status = ?, duration_seconds = ?, turns_json = ?, metrics_json = ?, updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`,
		status, durationSec, string(turnsBytes), metricsStr, id,
	)
	if err != nil {
		return fmt.Errorf("failed to update practice turns: %w", err)
	}
	return nil
}

// UpdatePracticeConversationID stores the warm agent conversation_id for subsequent turns.
func (r *Repository) UpdatePracticeConversationID(id, conversationID string) error {
	_, err := r.db.Exec(`
		UPDATE practice_sessions
		SET conversation_id = ?, updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`,
		strings.TrimSpace(conversationID), id,
	)
	if err != nil {
		return fmt.Errorf("failed to update practice conversation_id: %w", err)
	}
	return nil
}

// UpdatePracticeVoiceSessionID stores the live voice PTY session ID (e.g. for Public Speaking Q&A).
func (r *Repository) UpdatePracticeVoiceSessionID(id, voiceSessionID string) error {
	_, err := r.db.Exec(`
		UPDATE practice_sessions
		SET voice_session_id = ?, updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`,
		strings.TrimSpace(voiceSessionID), id,
	)
	if err != nil {
		return fmt.Errorf("failed to update practice voice_session_id: %w", err)
	}
	return nil
}

// UpdatePracticePromptContext updates prompt_context (e.g. appending self-audit checklist notes).
func (r *Repository) UpdatePracticePromptContext(id, promptContext string) error {
	_, err := r.db.Exec(`
		UPDATE practice_sessions
		SET prompt_context = ?, updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`,
		strings.TrimSpace(promptContext), id,
	)
	if err != nil {
		return fmt.Errorf("failed to update practice prompt_context: %w", err)
	}
	return nil
}

// UpdatePracticeSubmission updates the written submission or tone before evaluation.
func (r *Repository) UpdatePracticeSubmission(id, submissionText, tone string, durationSec int) error {
	_, err := r.db.Exec(`
		UPDATE practice_sessions
		SET submission_text = ?, tone = COALESCE(NULLIF(?, ''), tone), duration_seconds = CASE WHEN ? > 0 THEN ? ELSE duration_seconds END,
			updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`,
		submissionText, tone, durationSec, durationSec, id,
	)
	if err != nil {
		return fmt.Errorf("failed to update practice submission: %w", err)
	}
	return nil
}

// UpdatePracticeEvaluation persists evaluation status, overall score, subscores, verdict, feedback, and improved draft.
func (r *Repository) UpdatePracticeEvaluation(id, status, feedbackStatus string, overallScore int, subscores []models.PracticeSubscore, verdict, markdown, improvedDraft string) error {
	subBytes, _ := json.Marshal(subscores)
	if len(subBytes) == 0 || string(subBytes) == "null" {
		subBytes = []byte("[]")
	}
	_, err := r.db.Exec(`
		UPDATE practice_sessions
		SET status = COALESCE(NULLIF(?, ''), status),
			feedback_status = ?, overall_score = ?, subscores_json = ?,
			verdict = ?, feedback_markdown = ?, improved_draft = ?,
			updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`,
		status, feedbackStatus, overallScore, string(subBytes), verdict, markdown, improvedDraft, id,
	)
	if err != nil {
		return fmt.Errorf("failed to update practice evaluation: %w", err)
	}
	return nil
}

// GetPracticeSession retrieves a practice session by ID.
func (r *Repository) GetPracticeSession(id string) (*models.PracticeSession, error) {
	row := r.db.QueryRow("SELECT "+practiceCols+" FROM practice_sessions WHERE id = ?", id)
	return scanPracticeSession(row)
}

// GetPracticeSessionByVoiceID retrieves a practice session linked to a voice PTY session ID.
func (r *Repository) GetPracticeSessionByVoiceID(voiceSessionID string) (*models.PracticeSession, error) {
	row := r.db.QueryRow("SELECT "+practiceCols+" FROM practice_sessions WHERE voice_session_id = ?", voiceSessionID)
	return scanPracticeSession(row)
}

// ListPracticeSessions returns practice sessions filtered optionally by module_id and placement_id.
func (r *Repository) ListPracticeSessions(moduleID string, placementID *int64, limit int) ([]models.PracticeSession, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	query := "SELECT " + practiceCols + " FROM practice_sessions"
	var conds []string
	var args []any
	if strings.TrimSpace(moduleID) != "" {
		conds = append(conds, "module_id = ?")
		args = append(args, strings.TrimSpace(moduleID))
	}
	if placementID != nil && *placementID > 0 {
		conds = append(conds, "placement_id = ?")
		args = append(args, *placementID)
	}
	if len(conds) > 0 {
		query += " WHERE " + strings.Join(conds, " AND ")
	}
	query += " ORDER BY created_at DESC, rowid DESC LIMIT ?"
	args = append(args, limit)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to list practice sessions: %w", err)
	}
	defer rows.Close()

	out := make([]models.PracticeSession, 0)
	for rows.Next() {
		item, scanErr := scanPracticeSession(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("failed to scan practice session: %w", scanErr)
		}
		out = append(out, *item)
	}
	return out, rows.Err()
}

// DeletePracticeSession removes a practice session by ID.
func (r *Repository) DeletePracticeSession(id string) error {
	res, err := r.db.Exec("DELETE FROM practice_sessions WHERE id = ?", id)
	if err != nil {
		return fmt.Errorf("failed to delete practice session: %w", err)
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// GetPracticeModuleStats aggregates session counts and score statistics per module.
func (r *Repository) GetPracticeModuleStats() (map[models.PracticeModuleID]models.ModuleProgressSummary, error) {
	rows, err := r.db.Query(`
		SELECT
			module_id,
			COUNT(*) AS total_sessions,
			SUM(CASE WHEN feedback_status = 'ready' AND LOWER(verdict) != 'incomplete' THEN 1 ELSE 0 END) AS evaluated_count,
			COALESCE(ROUND(AVG(CASE WHEN feedback_status = 'ready' AND LOWER(verdict) != 'incomplete' THEN overall_score END)), 0) AS avg_score,
			COALESCE(MAX(CASE WHEN feedback_status = 'ready' AND LOWER(verdict) != 'incomplete' THEN overall_score END), 0) AS best_score,
			MAX(created_at) AS last_practiced
		FROM practice_sessions
		GROUP BY module_id
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to aggregate practice stats: %w", err)
	}
	defer rows.Close()

	out := make(map[models.PracticeModuleID]models.ModuleProgressSummary)
	for rows.Next() {
		var modID string
		var total, evaluated, avg, best int
		var lastPracticed sql.NullString
		if scanErr := rows.Scan(&modID, &total, &evaluated, &avg, &best, &lastPracticed); scanErr != nil {
			return nil, scanErr
		}
		summary := models.ModuleProgressSummary{
			ModuleID:      models.PracticeModuleID(modID),
			TotalSessions: total,
			Evaluated:     evaluated,
			AvgScore:      avg,
			BestScore:     best,
		}
		if lastPracticed.Valid {
			summary.LastPracticed = strings.TrimSpace(lastPracticed.String)
		}
		out[summary.ModuleID] = summary
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Populate latest evaluated score per module.
	for modID, summary := range out {
		var latestScore int
		err := r.db.QueryRow(`
			SELECT overall_score FROM practice_sessions
			WHERE module_id = ? AND feedback_status = 'ready' AND LOWER(verdict) != 'incomplete'
			ORDER BY created_at DESC, rowid DESC LIMIT 1`, string(modID),
		).Scan(&latestScore)
		if err == nil {
			summary.LatestScore = latestScore
			out[modID] = summary
		}
	}

	return out, nil
}

// ListRecentPracticeTopics returns up to limit distinct non-empty topics previously used for moduleID, most recent first.
func (r *Repository) ListRecentPracticeTopics(moduleID models.PracticeModuleID, limit int) ([]string, error) {
	if limit <= 0 || limit > 50 {
		limit = 15
	}
	rows, err := r.db.Query(`
		SELECT topic FROM practice_sessions
		WHERE module_id = ? AND TRIM(topic) != ''
		ORDER BY created_at DESC, rowid DESC
		LIMIT ?`, string(moduleID), limit*2)
	if err != nil {
		return nil, fmt.Errorf("failed to list recent practice topics: %w", err)
	}
	defer rows.Close()

	seen := make(map[string]struct{}, limit)
	out := make([]string, 0, limit)
	for rows.Next() {
		var topic string
		if scanErr := rows.Scan(&topic); scanErr != nil {
			return nil, scanErr
		}
		trimmed := strings.TrimSpace(topic)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, trimmed)
		if len(out) >= limit {
			break
		}
	}
	return out, rows.Err()
}
