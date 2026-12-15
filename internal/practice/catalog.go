package practice

import "placement-tracker/internal/models"

// Catalog returns all 8 Soft Skills & Readiness modules in display order.
// Activities define structure and timing only; specific prompts are generated dynamically so they stay fresh and non-repeating.
func Catalog() []models.PracticeModuleMeta {
	return []models.PracticeModuleMeta{
		{
			ID:             models.ModuleCommunication,
			Title:          "Communication",
			Subtitle:       "Spoken clarity, concise phrasing, and filler control",
			Category:       "spoken",
			SupportedModes: []string{"voice"},
			DefaultMode:    "voice",
			HasAudioReplay: true,
			RubricCriteria: []string{"Articulation & Clarity", "Conciseness & Flow", "Vocabulary Precision", "Filler Control"},
			Activities: []models.PracticeActivity{
				{
					ID:          "voice_conversation",
					Title:       "Voice Conversation",
					Description: "Natural back-and-forth workplace and campus conversation with real-time clarity coaching.",
					Modes:       []string{"voice"},
					DefaultMode: "voice",
					PromptStyle: "conversational",
				},
				{
					ID:           "pronunciation_fluency",
					Title:        "Articulation & Pacing Drill",
					Description:  "Paced speaking exercises targeting crisp phrasing, emphasis, and reducing filler words via recorded playback.",
					Modes:        []string{"voice"},
					DefaultMode:  "voice",
					PromptStyle:  "conversational",
					SpeakSeconds: 45,
				},
				{
					ID:          "technical_clarity",
					Title:       "Explaining Technical Concepts Simply",
					Description: "Translate dense engineering topics for non-technical or cross-functional listeners.",
					Modes:       []string{"voice"},
					DefaultMode: "voice",
					PromptStyle: "conversational",
				},
			},
		},
		{
			ID:              models.ModulePublicSpeaking,
			Title:           "Public Speaking",
			Subtitle:        "Impromptu topics and structured presentations",
			Category:        "spoken",
			SupportedModes:  []string{"voice"},
			DefaultMode:     "voice",
			HasAudioReplay:  true,
			HasWebcamMirror: true,
			RubricCriteria:  []string{"Opening Hook", "Structure & Signposting", "Delivery & Pacing", "Closing Impact"},
			Activities: []models.PracticeActivity{
				{
					ID:           "impromptu_speech",
					Title:        "Impromptu Topic",
					Description:  "1-minute preparation countdown followed by a 2-minute structured talk and speech-driven Q&A.",
					Modes:        []string{"voice"},
					DefaultMode:  "voice",
					PromptStyle:  "timed_talk",
					PrepSeconds:  60,
					SpeakSeconds: 120,
				},
				{
					ID:           "structured_presentation",
					Title:        "Structured Presentation",
					Description:  "Deliver a 3-minute executive or project presentation with signposting and audience Q&A.",
					Modes:        []string{"voice"},
					DefaultMode:  "voice",
					PromptStyle:  "timed_talk",
					PrepSeconds:  60,
					SpeakSeconds: 180,
				},
			},
		},
		{
			ID:             models.ModuleGroupDiscussion,
			Title:          "Group Discussion",
			Subtitle:       "AI-powered GD simulations with Moderator and peer personas",
			Category:       "interpersonal",
			SupportedModes: []string{"voice", "text"},
			DefaultMode:    "voice",
			RubricCriteria: []string{"Initiative & Framing", "Content & Evidence", "Active Listening & Building", "Constructive Disagreement"},
			Activities: []models.PracticeActivity{
				{
					ID:          "gd_campus",
					Title:       "Campus Placement GD",
					Description: "Simulated group discussion with a Moderator, an analytical peer (Ananya), and a contrarian peer (Rohan).",
					Modes:       []string{"voice", "text"},
					DefaultMode: "voice",
					PromptStyle: "multi_speaker_gd",
				},
				{
					ID:          "gd_case_debate",
					Title:       "Case & Ethics Debate",
					Description: "Debate product, privacy, or prioritization dilemmas with competing peer viewpoints.",
					Modes:       []string{"voice", "text"},
					DefaultMode: "voice",
					PromptStyle: "multi_speaker_gd",
				},
			},
		},
		{
			ID:              models.ModuleInterviewEtiquette,
			Title:           "Interview Etiquette",
			Subtitle:        "HR questions, body language, and professional conduct",
			Category:        "interpersonal",
			SupportedModes:  []string{"voice"},
			DefaultMode:     "voice",
			HasWebcamMirror: true,
			HasChecklist:    true,
			RubricCriteria:  []string{"STAR & Clarity", "Composure & Tone", "Professional Conduct", "Role Alignment"},
			Activities: []models.PracticeActivity{
				{
					ID:          "hr_behavioral",
					Title:       "HR Behavioral & Fit",
					Description: "Practice core HR prompts with strict feedback on tone, ownership, and STAR structure.",
					Modes:       []string{"voice"},
					DefaultMode: "voice",
					PromptStyle: "conversational",
				},
				{
					ID:          "body_language_conduct",
					Title:       "Virtual Presence & Composure Drill",
					Description: "Use the camera mirror & conduct checklist while practicing crisp openings, composure under curveballs, and closing questions.",
					Modes:       []string{"voice"},
					DefaultMode: "voice",
					PromptStyle: "conversational",
				},
			},
		},
		{
			ID:             models.ModuleCriticalThinking,
			Title:          "Critical Thinking",
			Subtitle:       "Situational judgement and root-cause problem solving",
			Category:       "reasoning",
			SupportedModes: []string{"text", "voice"},
			DefaultMode:    "text",
			RubricCriteria: []string{"Problem Decomposition", "Trade-off Analysis", "Risk Awareness", "Decision Justification"},
			Activities: []models.PracticeActivity{
				{
					ID:          "situational_judgement",
					Title:       "Situational Judgement (SJT)",
					Description: "Navigate ambiguous workplace dilemmas with shifting constraints and stakeholder pressure.",
					Modes:       []string{"text", "voice"},
					DefaultMode: "text",
					PromptStyle: "sjt_dossier",
				},
				{
					ID:          "root_cause_case",
					Title:       "Root-Cause Problem Solving",
					Description: "Investigate ambiguous drops in engagement, missed targets, or operational bottlenecks by testing assumptions and isolating root causes.",
					Modes:       []string{"text", "voice"},
					DefaultMode: "text",
					PromptStyle: "rca_investigation",
				},
			},
		},
		{
			ID:             models.ModuleTeamwork,
			Title:          "Teamwork",
			Subtitle:       "Conflict resolution and collaboration scenarios",
			Category:       "interpersonal",
			SupportedModes: []string{"text", "voice"},
			DefaultMode:    "text",
			RubricCriteria: []string{"Empathy & Listening", "Constructive Framing", "Accountability", "Shared Outcome Focus"},
			Activities: []models.PracticeActivity{
				{
					ID:          "conflict_resolution",
					Title:       "Conflict Resolution Roleplay",
					Description: "De-escalate tension and reach alignment with a defensive or overwhelmed teammate.",
					Modes:       []string{"text", "voice"},
					DefaultMode: "text",
					PromptStyle: "roleplay_dossier",
				},
				{
					ID:          "cross_team_collab",
					Title:       "Cross-Functional Collaboration",
					Description: "Align engineering, product, and design when priorities or timelines collide.",
					Modes:       []string{"text", "voice"},
					DefaultMode: "text",
					PromptStyle: "roleplay_dossier",
				},
			},
		},
		{
			ID:             models.ModuleLeadership,
			Title:          "Leadership",
			Subtitle:       "Decision-making and ownership scenarios",
			Category:       "reasoning",
			SupportedModes: []string{"text", "voice"},
			DefaultMode:    "text",
			RubricCriteria: []string{"Ownership & Bias to Action", "Stakeholder Alignment", "Decision Clarity", "Team Empowerment"},
			Activities: []models.PracticeActivity{
				{
					ID:          "ownership_under_risk",
					Title:       "Ownership Under Risk",
					Description: "Step up when ownership is unclear during a slipped deliverable, team mistake, or high-stakes decision.",
					Modes:       []string{"text", "voice"},
					DefaultMode: "text",
					PromptStyle: "roleplay_dossier",
				},
				{
					ID:          "mentoring_pushback",
					Title:       "Stakeholder Pushback & Mentoring",
					Description: "Push back constructively on unrealistic timelines or coach a struggling junior peer.",
					Modes:       []string{"text", "voice"},
					DefaultMode: "text",
					PromptStyle: "roleplay_dossier",
				},
			},
		},
		{
			ID:             models.ModuleProfessionalWriting,
			Title:          "Professional Writing",
			Subtitle:       "Emails and workplace communication",
			Category:       "written",
			SupportedModes: []string{"writing"},
			DefaultMode:    "writing",
			RubricCriteria: []string{"Clarity & Structure", "Tone & Professionalism", "Conciseness", "Actionable Closing"},
			Activities: []models.PracticeActivity{
				{
					ID:          "outreach_referral",
					Title:       "Cold Outreach / Referral Request",
					Description: "Write a crisp, high-signal outreach email or LinkedIn message without fluff.",
					Modes:       []string{"writing"},
					DefaultMode: "writing",
					PromptStyle: "email_brief",
				},
				{
					ID:          "interview_followup",
					Title:       "Interview Follow-Up & Offer Note",
					Description: "Draft post-interview thank-you notes, timeline checks, or respectful offer clarifications.",
					Modes:       []string{"writing"},
					DefaultMode: "writing",
					PromptStyle: "email_brief",
				},
				{
					ID:          "workplace_update",
					Title:       "Workplace Escalation & Status Update",
					Description: "Communicate delays, blockers, or project status clearly to managers and cross-team partners.",
					Modes:       []string{"writing"},
					DefaultMode: "writing",
					PromptStyle: "email_brief",
				},
			},
		},
	}
}

// LookupModule finds a module by ID.
func LookupModule(id models.PracticeModuleID) (models.PracticeModuleMeta, bool) {
	for _, m := range Catalog() {
		if m.ID == id {
			return m, true
		}
	}
	return models.PracticeModuleMeta{}, false
}

// LookupActivity finds an activity within a module, falling back to the first activity.
func LookupActivity(mod models.PracticeModuleMeta, activityID string) models.PracticeActivity {
	for _, a := range mod.Activities {
		if a.ID == activityID {
			return a
		}
	}
	if len(mod.Activities) > 0 {
		return mod.Activities[0]
	}
	return models.PracticeActivity{}
}
