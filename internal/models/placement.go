package models

import "time"

type EligibilityVerdict string

const (
	VerdictEligible   EligibilityVerdict = "ELIGIBLE"
	VerdictBorderline EligibilityVerdict = "BORDERLINE"
	VerdictIneligible EligibilityVerdict = "INELIGIBLE"
)

type PlacementStatus string

const (
	StatusDiscovered PlacementStatus = "Discovered"
	StatusApplied    PlacementStatus = "Applied"
	StatusOA         PlacementStatus = "OA Scheduled"
	StatusInterview  PlacementStatus = "Interview"
	StatusOffer      PlacementStatus = "Offer"
	StatusRejected   PlacementStatus = "Rejected"
)

// ValidStatuses lists all allowed statuses in order of progression
var ValidStatuses = []PlacementStatus{
	StatusDiscovered,
	StatusApplied,
	StatusOA,
	StatusInterview,
	StatusOffer,
	StatusRejected,
}

type Placement struct {
	ID                 int64              `json:"id"`
	ReportNumber       int                `json:"report_number"`
	CompanyName        string             `json:"company_name"`
	Role               string             `json:"role"`
	JobType            string             `json:"job_type"` // e.g., Full-time, Internship, FTE + Intern
	Tier               string             `json:"tier"`     // Super Dream, Dream, Core, Mass
	Location           string             `json:"location"`
	CTC                string             `json:"ctc"`
	CTCNumeric         float64            `json:"ctc_numeric"`
	Stipend            string             `json:"stipend"`
	EligibilityVerdict   EligibilityVerdict `json:"eligibility_verdict"`
	EligibilityReasons   []string           `json:"eligibility_reasons"`
	MinCGPA              float64            `json:"min_cgpa"`
	MinTenthPercentage   float64            `json:"min_tenth_percentage"`
	MinTwelfthPercentage float64            `json:"min_twelfth_percentage"`
	MaxActiveBacklogs    *int               `json:"max_active_backlogs"`
	AllowedDegrees       []string           `json:"allowed_degrees"`
	AllowedBranches      []string           `json:"allowed_branches"`
	GraduationYear       int                `json:"graduation_year"`
	MatchScore           int                `json:"match_score"` // 0 to 100
	MatchingSkills       []string           `json:"matching_skills"`
	MissingSkills        []string           `json:"missing_skills"`
	PrepInsights         []string           `json:"prep_insights"`
	SelectionRounds      []string           `json:"selection_rounds"`
	Deadline             string             `json:"deadline"`
	OADate               string             `json:"oa_date"`
	InterviewDate        string             `json:"interview_date"`
	ApplyURL             string             `json:"apply_url"`
	RawMessage           string             `json:"raw_message"`
	Status               PlacementStatus    `json:"status"`
	Notes                string             `json:"notes"`
	Source               string             `json:"source"`
	ContactPerson        string             `json:"contact_person"`
	ContactEmail         string             `json:"contact_email"`
	FollowUpDate         string             `json:"follow_up_date"`
	RejectionReason      string             `json:"rejection_reason"`
	RoundNotes           string             `json:"round_notes"`
	NeedsReverify        bool               `json:"needs_reverify"`
	Archived             bool               `json:"archived"`
	ReportPath           string             `json:"report_path"`
	UploadedFilesPath    string             `json:"uploaded_files_path"`
	CreatedAt            time.Time          `json:"created_at"`
	UpdatedAt            time.Time          `json:"updated_at"`
}

type StatusLogEntry struct {
	ID          int64     `json:"id"`
	PlacementID int64     `json:"placement_id"`
	FromStatus  string    `json:"from_status"`
	ToStatus    string    `json:"to_status"`
	ChangedAt   time.Time `json:"changed_at"`
	Source      string    `json:"source"`
	Note        string    `json:"note"`
}

type SkillFrequency struct {
	Skill string `json:"skill"`
	Count int    `json:"count"`
}

type FunnelStageMetric struct {
	Stage             string   `json:"stage"`
	ReachedCount      int      `json:"reached_count"`
	ConversionPct     float64  `json:"conversion_pct"`
	StepConversionPct float64  `json:"step_conversion_pct"`
	MedianDays        *float64 `json:"median_days,omitempty"`
}

type PlacementMetrics struct {
	TotalDrives    int                 `json:"total_drives"`
	EligibleCount  int                 `json:"eligible_count"`
	AppliedCount   int                 `json:"applied_count"`
	OACount        int                 `json:"oa_count"`
	InterviewCount int                 `json:"interview_count"`
	OfferCount     int                 `json:"offer_count"`
	RejectedCount  int                 `json:"rejected_count"`
	AvgCTC         float64             `json:"avg_ctc"`
	MaxCTC         float64             `json:"max_ctc"`
	TopSkills      []SkillFrequency    `json:"top_skills"`
	MatchedSkills  []SkillFrequency    `json:"matched_skills"`
	MissingSkills  []SkillFrequency    `json:"missing_skills"`
	FunnelStages   []FunnelStageMetric `json:"funnel_stages"`
}
