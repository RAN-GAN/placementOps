package models

import (
	"encoding/json"
	"os"
)

type EducationProfile struct {
	College           string  `json:"college"`
	Degree            string  `json:"degree"`
	Branch            string  `json:"branch"`
	BranchCode        string  `json:"branch_code"`
	GraduationYear    int     `json:"graduation_year"`
	CurrentSemester   int     `json:"current_semester"`
	CGPA              float64 `json:"cgpa"`
	TenthPercentage   float64 `json:"tenth_percentage"`
	TwelfthPercentage float64 `json:"twelfth_percentage"`
	ActiveBacklogs    int     `json:"active_backlogs"`
	HistoryBacklogs   int     `json:"history_of_backlogs"`
}

type PreferencesProfile struct {
	TargetRoles        []string `json:"target_roles"`
	MinCTCLPA          float64  `json:"min_ctc_lpa"`
	PreferredLocations []string `json:"preferred_locations"`
	JobTypes           []string `json:"job_types"`
}

type SkillsProfile struct {
	Languages         []string `json:"languages"`
	Frontend          []string `json:"frontend"`
	Backend           []string `json:"backend"`
	Databases         []string `json:"databases"`
	ToolsAndDevOps    []string `json:"tools_and_devops"`
	CoreCS            []string `json:"core_cs"`
	SystemsNetworking []string `json:"systems_networking,omitempty"`
	AI                []string `json:"ai,omitempty"`
	Security          []string `json:"security,omitempty"`
}

type ProjectProfile struct {
	Title       string   `json:"title"`
	TechStack   []string `json:"tech_stack"`
	Description string   `json:"description"`
}

type ExperienceProfile struct {
	Role        string `json:"role"`
	Company     string `json:"company"`
	Duration    string `json:"duration"`
	Description string `json:"description"`
}

type CodingProfiles struct {
	LeetCode   string `json:"leetcode,omitempty"`
	Codeforces string `json:"codeforces,omitempty"`
	HackerRank string `json:"hackerrank,omitempty"`
	CodeChef   string `json:"codechef,omitempty"`
}

type ResumeMeta struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	Size       int64  `json:"size"`
	Type       string `json:"type"`
	UploadedAt string `json:"uploaded_at"`
}

type CandidateProfile struct {
	Name                string              `json:"name"`
	Email               string              `json:"email"`
	Phone               string              `json:"phone"`
	Location            string              `json:"location,omitempty"`
	LinkedIn            string              `json:"linkedin,omitempty"`
	GitHub              string              `json:"github,omitempty"`
	Portfolio           string              `json:"portfolio,omitempty"`
	CodingProfiles      *CodingProfiles     `json:"coding_profiles,omitempty"`
	Education           EducationProfile    `json:"education"`
	Preferences         PreferencesProfile  `json:"preferences"`
	Skills              SkillsProfile       `json:"skills"`
	Projects            []ProjectProfile    `json:"projects"`
	Experience          []ExperienceProfile `json:"experience,omitempty"`
	Certifications      []string            `json:"certifications,omitempty"`
	Achievements        []string            `json:"achievements,omitempty"`
	Resume              *ResumeMeta         `json:"resume,omitempty"`
	OnboardingCompleted bool                `json:"onboarding_completed,omitempty"`
}

// LoadProfile reads and unmarshals profile.json
func LoadProfile(path string) (*CandidateProfile, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var p CandidateProfile
	if err := json.Unmarshal(data, &p); err != nil {
		return nil, err
	}
	return &p, nil
}
