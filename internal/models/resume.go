package models

import "time"

type Resume struct {
	ID             int64      `json:"id"`
	PlacementID    *int64     `json:"placement_id,omitempty"`
	CompanyName    string     `json:"company_name,omitempty"`
	Role           string     `json:"role,omitempty"`
	Name           string     `json:"name"`
	Slug           string     `json:"slug"`
	IsMaster       bool       `json:"is_master"`
	TemplateID     string     `json:"template_id"`
	SourcePath     string     `json:"source_path"`
	PDFPath        string     `json:"pdf_path"`
	PageCount      int        `json:"page_count"`
	CompileStatus  string     `json:"compile_status"`
	CompileLog     string     `json:"compile_log"`
	TailorNotes    string     `json:"tailor_notes"`
	LastCompiledAt *time.Time `json:"last_compiled_at,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
}

type ResumeAssistantMessage struct {
	ID             int64     `json:"id"`
	ResumeID       int64     `json:"resume_id"`
	Role           string    `json:"role"` // "user" | "assistant"
	Content        string    `json:"content"`
	ProposedSource string    `json:"proposed_source"`
	Applied        bool      `json:"applied"`
	CreatedAt      time.Time `json:"created_at"`
}
