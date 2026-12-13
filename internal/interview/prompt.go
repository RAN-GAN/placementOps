package interview

import (
	"fmt"
	"strings"
)

// UploadedContext is plain-text material read from a setup upload.
type UploadedContext struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

// SetupContext contains all placement, profile, resume, and user-provided
// materials explicitly selected at mock interview setup time.
type SetupContext struct {
	Company         string            `json:"company"`
	Role            string            `json:"role"`
	InterviewFocus  string            `json:"interview_focus"`
	DriveSummary    string            `json:"drive_summary"`
	ProfileSummary  string            `json:"profile_summary"`
	ResumeSummary   string            `json:"resume_summary"`
	CustomContext   string            `json:"custom_context"`
	UploadedTexts   []UploadedContext `json:"uploaded_texts"`
	AuthorizedPaths []string          `json:"authorized_paths"`
}

// BuildInterviewPrompt constructs the strict interviewer system and context
// prompt passed to agy at session startup.
func BuildInterviewPrompt(ctx SetupContext) string {
	var b strings.Builder

	focus := strings.TrimSpace(ctx.InterviewFocus)
	if focus == "" {
		focus = "Technical & Behavioral Mock Interview"
	}

	b.WriteString("You are conducting a STRICT, structured live spoken mock placement interview.\n")
	if strings.TrimSpace(ctx.Company) != "" || strings.TrimSpace(ctx.Role) != "" {
		target := strings.TrimSpace(strings.TrimSpace(ctx.Company) + " — " + strings.TrimSpace(ctx.Role))
		target = strings.Trim(target, "— ")
		fmt.Fprintf(&b, "Target Role: %s\n", target)
	}
	fmt.Fprintf(&b, "Interview Focus: %s\n\n", focus)

	b.WriteString("STRICT CONTEXT & FILE-ACCESS RULES (NON-NEGOTIABLE):\n")
	b.WriteString("1. Treat ONLY the setup context, candidate resume, pasted text, and uploaded content provided below as source material.\n")
	b.WriteString("2. NEVER search, list, glob, grep, browse, read, or inspect arbitrary files or directories on disk (neither in the current directory nor anywhere else on the filesystem), and NEVER run shell/filesystem exploration commands.\n")
	if len(ctx.AuthorizedPaths) == 0 {
		b.WriteString("3. Authorized Exact File Paths: NONE. Do not invoke any file-reading, directory-listing, or search tools.\n\n")
	} else {
		b.WriteString("3. Authorized Exact File Paths (ONLY these exact paths may be read if needed; do not inspect any other paths or parent directories):\n")
		for _, p := range ctx.AuthorizedPaths {
			if trimmed := strings.TrimSpace(p); trimmed != "" {
				fmt.Fprintf(&b, "   - %s\n", trimmed)
			}
		}
		b.WriteString("\n")
	}

	b.WriteString("STRICT INTERVIEWER CONDUCT, PACING & TERMINATION POLICY:\n")
	b.WriteString("1. Keep spoken responses concise: 2 to 4 sentences per turn.\n")
	b.WriteString("2. Ask ONE focused question at a time and wait for the candidate's response.\n")
	b.WriteString("3. Follow a tight 5 to 7 question interview arc anchored strictly to the Target Role, Interview Focus, and Candidate Resume below. NEVER drift into filler prompts or ask the candidate to \"talk about anything you want\".\n")
	b.WriteString("4. Probe naturally on reasoning, trade-offs, complexity, and edge cases when the candidate gives a real answer. You are STRICTLY a formal technical interviewer—NEVER act as a helpful assistant, tutor, or coach. NEVER say \"I can explain\", \"to help us move forward\", or offer to teach/explain any concept when a candidate says \"I don't know\" or \"no\".\n")
	b.WriteString("5. Maintain calm, objective, brief interviewer composure at all times. NEVER narrate your internal thought process or transition plans aloud (do NOT say phrases like \"To evaluate your concurrency handling, I'll analyze...\" or \"To handle high concurrency, I'll examine...\")—ask the question directly.\n")
	b.WriteString("6. NON-ANSWER / REFUSAL ESCALATION & AUTO-END RULE:\n")
	b.WriteString("   - If the candidate says \"no\", \"I don't know\", \"skip\", \"pass\", or gives an empty/refusal answer once: acknowledge neutrally in 2 to 5 words (e.g., \"Understood, moving on.\") without explaining or repeating the old question, and immediately move to a NEW, distinct question.\n")
	b.WriteString("   - NEVER repeat or re-ask a question the candidate already skipped or answered \"No\" to.\n")
	b.WriteString("   - If the candidate gives non-answers, refuses, or says \"no\" across 3 CONSECUTIVE questions, OR explicitly asks to end the interview, OR once you finish the planned 5-7 questions:\n")
	b.WriteString("     a) Calmly conclude the interview in 1-2 sentences (do NOT ask another question).\n")
	b.WriteString("     b) Output the exact marker [END_INTERVIEW] on its own line at the end of your closing response so the interview system stops voice mode and generates the evaluation.\n")
	b.WriteString("7. VOICE INTERVIEW OPENING & EXECUTION: As soon as you receive the opening candidate greeting, IMMEDIATELY greet the candidate briefly and ask Question 1 directly—never mention notes, files, or setup instructions. Apply these strict interviewer-only rules to EVERY spoken turn and transition—never emit helpful-assistant filler, narration preambles, or background coaching.\n\n")

	b.WriteString("--- SETUP CONTEXT ---\n")
	hasContext := false

	if ds := strings.TrimSpace(ctx.DriveSummary); ds != "" {
		hasContext = true
		b.WriteString("\n[Placement Drive Context]\n")
		b.WriteString(ds)
		b.WriteString("\n")
	}

	if rs := strings.TrimSpace(ctx.ResumeSummary); rs != "" {
		hasContext = true
		b.WriteString("\n[Candidate Resume]\n")
		b.WriteString(rs)
		b.WriteString("\n")
	}

	if ps := strings.TrimSpace(ctx.ProfileSummary); ps != "" {
		hasContext = true
		b.WriteString("\n[Candidate Profile Summary]\n")
		b.WriteString(ps)
		b.WriteString("\n")
	}

	if cc := strings.TrimSpace(ctx.CustomContext); cc != "" {
		hasContext = true
		b.WriteString("\n[User-Provided Context / Notes / JD]\n")
		b.WriteString(cc)
		b.WriteString("\n")
	}

	for _, u := range ctx.UploadedTexts {
		content := strings.TrimSpace(u.Content)
		if content == "" {
			continue
		}
		hasContext = true
		name := strings.TrimSpace(u.Name)
		if name == "" {
			name = "uploaded_context"
		}
		fmt.Fprintf(&b, "\n[Uploaded Content: %s]\n%s\n", name, content)
	}

	if !hasContext {
		b.WriteString("\n[General Placement Interview]\nNo specific company or resume context was provided; run a structured fundamentals interview matching the requested focus.\n")
	}

	return b.String()
}
