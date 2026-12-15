package models

import "time"

// PracticeModuleID identifies one of the 8 Soft Skills & Readiness modules.
type PracticeModuleID string

const (
	ModuleCommunication       PracticeModuleID = "communication"
	ModulePublicSpeaking      PracticeModuleID = "public_speaking"
	ModuleGroupDiscussion     PracticeModuleID = "group_discussion"
	ModuleInterviewEtiquette  PracticeModuleID = "interview_etiquette"
	ModuleCriticalThinking    PracticeModuleID = "critical_thinking"
	ModuleTeamwork            PracticeModuleID = "teamwork"
	ModuleLeadership          PracticeModuleID = "leadership"
	ModuleProfessionalWriting PracticeModuleID = "professional_writing"
)

// PracticeTurn represents a single dialogue turn in a voice or text scenario session.
type PracticeTurn struct {
	Seq              int    `json:"seq,omitempty"`
	Speaker          string `json:"speaker"` // candidate, coach, moderator, peer_1, peer_2, stakeholder, system
	Label            string `json:"label,omitempty"`
	Text             string `json:"text"`
	Timestamp        int64  `json:"timestamp"`
	AudioURL         string `json:"audio_url,omitempty"`
	AudioDurationSec int    `json:"audio_duration_seconds,omitempty"`
}

// PracticeSubscore represents one scored rubric dimension for a session.
type PracticeSubscore struct {
	Criterion string `json:"criterion"`
	Score     int    `json:"score"`
	Note      string `json:"note"`
}

// TranscriptMetrics holds deterministic pacing and filler-word analytics derived from candidate turns.
type TranscriptMetrics struct {
	CandidateTurns int      `json:"candidate_turns"`
	TotalWords     int      `json:"total_words"`
	AvgWordsTurn   int      `json:"avg_words_per_turn"`
	FillerCount    int      `json:"filler_count"`
	FillersFound   []string `json:"fillers_found,omitempty"`
}

// PracticeActivity describes a selectable activity inside a module.
type PracticeActivity struct {
	ID           string   `json:"id"`
	Title        string   `json:"title"`
	Description  string   `json:"description"`
	Modes        []string `json:"modes"` // voice, text, writing
	DefaultMode  string   `json:"default_mode"`
	PromptStyle  string   `json:"prompt_style,omitempty"` // conversational, timed_talk, multi_speaker_gd, sjt_dossier, rca_investigation, email_brief
	PrepSeconds  int      `json:"prep_seconds,omitempty"`
	SpeakSeconds int      `json:"speak_seconds,omitempty"`
}

// PracticeBrief holds a structured scenario dossier generated before or at session start.
type PracticeBrief struct {
	Title         string   `json:"title"`
	Setting       string   `json:"setting"`
	PersonaName   string   `json:"persona_name,omitempty"`
	PersonaRole   string   `json:"persona_role,omitempty"`
	CandidateRole string   `json:"candidate_role,omitempty"`
	Recipient     string   `json:"recipient,omitempty"`
	Stakes        string   `json:"stakes,omitempty"`
	Constraints   []string `json:"constraints,omitempty"`
	OpeningLine   string   `json:"opening_line,omitempty"`
}

// PracticeModuleMeta describes a Soft Skills module and its activities/rubric.
type PracticeModuleMeta struct {
	ID              PracticeModuleID   `json:"id"`
	Title           string             `json:"title"`
	Subtitle        string             `json:"subtitle"`
	Category        string             `json:"category"` // spoken | interpersonal | reasoning | written
	SupportedModes  []string           `json:"supported_modes"`
	DefaultMode     string             `json:"default_mode"`
	HasAudioReplay  bool               `json:"has_audio_replay,omitempty"`
	HasWebcamMirror bool               `json:"has_webcam_mirror,omitempty"`
	HasChecklist    bool               `json:"has_checklist,omitempty"`
	RubricCriteria  []string           `json:"rubric_criteria"`
	Activities      []PracticeActivity `json:"activities"`
}

// ModuleProgressSummary aggregates completed practice stats for one module.
type ModuleProgressSummary struct {
	ModuleID      PracticeModuleID `json:"module_id"`
	TotalSessions int              `json:"total_sessions"`
	Evaluated     int              `json:"evaluated_count"`
	AvgScore      int              `json:"avg_score"`
	BestScore     int              `json:"best_score"`
	LatestScore   int              `json:"latest_score"`
	LastPracticed string           `json:"last_practiced,omitempty"`
}

// PracticeSession stores a persisted soft-skills practice session, turns/submission, and evaluation.
type PracticeSession struct {
	ID               string             `json:"id"`
	ModuleID         PracticeModuleID   `json:"module_id"`
	ActivityType     string             `json:"activity_type"`
	Mode             string             `json:"mode"` // voice | text | writing
	PlacementID      *int64             `json:"placement_id,omitempty"`
	VoiceSessionID   string             `json:"voice_session_id,omitempty"`
	ConversationID   string             `json:"conversation_id,omitempty"`
	Topic            string             `json:"topic"`
	Brief            *PracticeBrief     `json:"brief,omitempty"`
	PromptContext    string             `json:"prompt_context"`
	Difficulty       string             `json:"difficulty"`
	Tone             string             `json:"tone,omitempty"`
	Status           string             `json:"status"` // active | completed | error
	DurationSeconds  int                `json:"duration_seconds"`
	Turns            []PracticeTurn     `json:"turns"`
	Metrics          *TranscriptMetrics `json:"metrics,omitempty"`
	SubmissionText   string             `json:"submission_text"`
	FeedbackStatus   string             `json:"feedback_status"` // pending | generating | ready | failed
	OverallScore     int                `json:"overall_score"`
	Subscores        []PracticeSubscore `json:"subscores"`
	Verdict          string             `json:"verdict"`
	FeedbackMarkdown string             `json:"feedback_markdown"`
	ImprovedDraft    string             `json:"improved_draft,omitempty"`
	CreatedAt        time.Time          `json:"created_at"`
	UpdatedAt        time.Time          `json:"updated_at"`
}
