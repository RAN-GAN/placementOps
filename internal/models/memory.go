package models

import "time"

// MemoryCategory classifies what kind of candidate memory an entry stores.
type MemoryCategory string

const (
	MemoryProject        MemoryCategory = "project"
	MemoryExperience     MemoryCategory = "experience"
	MemoryStory          MemoryCategory = "story"
	MemoryTechnicalClaim MemoryCategory = "technical_claim"
	MemoryWeaknessGap    MemoryCategory = "weakness_gap"
	MemoryFact           MemoryCategory = "fact"
)

// MemoryDetails stores structured project/experience context extracted from sessions or entered manually.
type MemoryDetails struct {
	TechStack        []string `json:"tech_stack,omitempty"`
	Architecture     string   `json:"architecture,omitempty"`
	UserOwnership    string   `json:"user_ownership,omitempty"`
	Metrics          []string `json:"metrics,omitempty"`
	TradeOffs        []string `json:"trade_offs,omitempty"`
	BugsOrChallenges []string `json:"bugs_or_challenges,omitempty"`
}

// CandidateMemory stores a persistent fact, project deep-dive, story, or open follow-up
// learned from voice/text interviews, soft-skills practice, or user edits.
type CandidateMemory struct {
	ID                string         `json:"id"`
	Category          MemoryCategory `json:"category"`
	Subject           string         `json:"subject"`
	NormalizedSubject string         `json:"normalized_subject,omitempty"`
	Summary           string         `json:"summary"`
	Details           MemoryDetails  `json:"details"`
	FollowUps         []string       `json:"follow_ups"`
	WeakSpots         []string       `json:"weak_spots"`
	SourceType        string         `json:"source_type"` // mock_interview | practice | manual
	SourceID          string         `json:"source_id,omitempty"`
	Pinned            bool           `json:"pinned"`
	Archived          bool           `json:"archived"`
	LastDiscussedAt   *time.Time     `json:"last_discussed_at,omitempty"`
	CreatedAt         time.Time      `json:"created_at"`
	UpdatedAt         time.Time      `json:"updated_at"`
}

// MemoryStats summarizes active learned memories for setup badges and UI tabs.
type MemoryStats struct {
	Total     int `json:"total"`
	Projects  int `json:"projects"`
	FollowUps int `json:"follow_ups"`
	WeakSpots int `json:"weak_spots"`
	Pinned    int `json:"pinned"`
}
