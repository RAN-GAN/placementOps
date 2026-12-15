package models

import "time"

// InterviewTurn represents one speaker turn or lifecycle marker in a mock interview.
type InterviewTurn struct {
	Seq       int    `json:"seq,omitempty"`
	Speaker   string `json:"speaker"` // "interviewer", "candidate", "system"
	Text      string `json:"text"`
	Timestamp int64  `json:"timestamp"`
}

// MockInterview stores a persisted spoken mock interview session, transcript,
// and post-interview evaluation feedback.
type MockInterview struct {
	ID               string             `json:"id"`
	PlacementID      *int64             `json:"placement_id,omitempty"`
	CompanyName      string             `json:"company_name"`
	Role             string             `json:"role"`
	InterviewFocus   string             `json:"interview_focus"`
	Mode             string             `json:"mode"` // voice | text
	Status           string             `json:"status"` // starting, connecting_voice, voice_live, active, completed, stopped, error
	EndReason        string             `json:"end_reason"`
	StartedAt        time.Time          `json:"started_at"`
	EndedAt          *time.Time         `json:"ended_at,omitempty"`
	DurationSeconds  int                `json:"duration_seconds"`
	Transcript       []InterviewTurn    `json:"transcript"`
	RawLog           string             `json:"raw_log"`
	FeedbackStatus   string             `json:"feedback_status"` // pending, generating, ready, failed
	OverallScore     int                `json:"overall_score"`
	Subscores        []PracticeSubscore `json:"subscores"`
	Verdict          string             `json:"verdict"`
	FeedbackMarkdown string             `json:"feedback_markdown"`
	WorkspaceText    string             `json:"workspace_text,omitempty"`
	CreatedAt        time.Time          `json:"created_at"`
	UpdatedAt        time.Time          `json:"updated_at"`
}
