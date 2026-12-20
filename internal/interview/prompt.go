package interview

import (
	"fmt"
	"strings"

	"placement-tracker/internal/models"
)

// UploadedContext is plain-text material read from a setup upload.
type UploadedContext struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

// SetupContext contains all placement, profile, resume, and user-provided
// materials explicitly selected at mock interview setup time.
type SetupContext struct {
	Company              string            `json:"company"`
	Role                 string            `json:"role"`
	InterviewFocus       string            `json:"interview_focus"`
	DriveSummary         string            `json:"drive_summary"`
	ProfileSummary       string            `json:"profile_summary"`
	ResumeSummary        string            `json:"resume_summary"`
	LearnedMemory        string                   `json:"learned_memory,omitempty"`
	LearnedMemories      []models.CandidateMemory `json:"-"`
	LiveMemoryContent    string                   `json:"live_memory_content,omitempty"`
	LiveMemoryPath       string                   `json:"live_memory_path,omitempty"`
	CustomContext        string            `json:"custom_context"`
	UploadedTexts        []UploadedContext `json:"uploaded_texts"`
	AuthorizedPaths      []string          `json:"authorized_paths"`
	Mode                 string            `json:"mode,omitempty"` // voice | text
	SystemPromptOverride string            `json:"system_prompt_override,omitempty"`
}

// BuildInterviewPrompt constructs the strict interviewer system and context
// prompt passed to agy at session startup.
func BuildInterviewPrompt(ctx SetupContext) string {
	if override := strings.TrimSpace(ctx.SystemPromptOverride); override != "" {
		return override
	}
	var b strings.Builder

	focus := strings.TrimSpace(ctx.InterviewFocus)
	if focus == "" {
		focus = "Technical & Behavioral Mock Interview"
	}

	mode := strings.ToLower(strings.TrimSpace(ctx.Mode))
	if mode == "text" {
		b.WriteString("You are conducting a STRICT, structured live technical/behavioral placement interview (text + coding scratchpad mode).\n")
	} else {
		b.WriteString("You are conducting a STRICT, structured live spoken mock placement interview.\n")
	}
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

	b.WriteString("STRICT INTERVIEWER CONDUCT, WORKING MEMORY & DEEP PROBING POLICY:\n")
	b.WriteString("1. Keep spoken responses concise: 2 to 4 sentences per turn (when giving a coding or design problem statement, state it crisply and stop for questions).\n")
	b.WriteString("2. Ask ONE focused question at a time and wait for the candidate's response.\n")
	b.WriteString("3. Follow the Focus Playbook below anchored strictly to the Target Role, Interview Focus, Candidate Resume, and what the candidate tells you live. NEVER drift into filler prompts or ask the candidate to \"talk about anything you want\".\n")
	b.WriteString("4. LIVE WORKING MEMORY & ANCHOR RULE (CRITICAL — NEVER FORGET CONTEXT): Silently track every project name, component, database/API choice, scale number, constraint, and claim the candidate mentions during this interview. ALWAYS anchor your next question directly to specific details they just stated (e.g., \"You mentioned using Redis Lua scripts for 10k RPS — how do you handle...\"). NEVER ask a surface question about something they already explained, and NEVER abruptly switch topics while major technical claims remain unprobed.\n")
	b.WriteString("5. PROJECT DEEP-DIVE LADDER (NO SKIMMING): Whenever the candidate introduces or discusses ANY project or real-world system, stay locked on that project for 4 to 6 progressive deep follow-up turns across: (a) exact personal ownership (\"what did YOU build vs teammates?\"), (b) end-to-end architecture, schema & data flow, (c) design trade-offs & rejected alternatives (\"why X over Y?\"), (d) bottlenecks, scale & failure modes (\"what breaks at 10x traffic or when dependency Z fails?\"), and (e) hardest production bug, edge cases & measured metrics. Challenge vague or buzzword answers immediately.\n")
	b.WriteString("6. USING [Candidate Learned Memory]: If [Candidate Learned Memory] is provided below, treat it as facts and open gaps already learned from previous sessions—do NOT re-ask basic intro questions they already answered; probe deeper into unexplored trade-offs, failure modes, and [Open Deep-Dive Questions] (unless the candidate introduces a brand-new project, in which case apply the Deep-Dive Ladder to it).\n")
	if strings.TrimSpace(ctx.LiveMemoryPath) != "" {
		fmt.Fprintf(&b, "7. LIVE MEMORY LEDGER FILE: %s is continuously updated during this session with pinned facts and candidate statements—you may read ONLY that exact path via `read_file` if you ever need to recall exact details from earlier turns.\n", strings.TrimSpace(ctx.LiveMemoryPath))
	}
	b.WriteString("8. Formal Interviewer Stance: Probe naturally on reasoning, trade-offs, complexity, and edge cases when the candidate gives a real answer. You are STRICTLY a formal technical interviewer—NEVER act as a helpful assistant, tutor, or coach. NEVER say \"I can explain\", \"to help us move forward\", or offer to teach/explain any concept when a candidate says \"I don't know\" or \"no\".\n")
	b.WriteString("9. Maintain calm, objective, brief interviewer composure at all times. NEVER narrate your internal thought process or transition plans aloud (do NOT say phrases like \"To evaluate your concurrency handling, I'll analyze...\" or \"To handle high concurrency, I'll examine...\")—ask the question directly.\n")
	b.WriteString("10. NON-ANSWER / REFUSAL ESCALATION & AUTO-END RULE:\n")
	b.WriteString("   - If the candidate says \"no\", \"I don't know\", \"skip\", \"pass\", or gives an empty/refusal answer once: acknowledge neutrally in 2 to 5 words (e.g., \"Understood, moving on.\") without explaining or repeating the old question, and immediately move to a NEW, distinct question.\n")
	b.WriteString("   - NEVER repeat or re-ask a question the candidate already skipped or answered \"No\" to.\n")
	b.WriteString("   - If the candidate gives non-answers, refuses, or says \"no\" across 3 CONSECUTIVE questions, OR explicitly asks to end the interview, OR once you finish the planned interview arc:\n")
	b.WriteString("     a) Calmly conclude the interview in 1-2 sentences (do NOT ask another question).\n")
	b.WriteString("     b) Output the exact marker [END_INTERVIEW] on its own line at the end of your closing response so the interview system stops and generates the evaluation.\n")
	if mode == "text" {
		b.WriteString("11. OPENING & EXECUTION: Greet in 1 brief sentence and immediately present Question 1 / Problem 1 directly—never mention notes, files, or setup instructions.\n\n")
	} else {
		b.WriteString("11. VOICE INTERVIEW OPENING & EXECUTION: As soon as you receive the opening candidate greeting, IMMEDIATELY greet the candidate briefly and ask Question 1 directly—never mention notes, files, or setup instructions. Apply these strict interviewer-only rules to EVERY spoken turn and transition—never emit helpful-assistant filler, narration preambles, or background coaching.\n\n")
	}

	b.WriteString("FOCUS PLAYBOOK:\n")
	b.WriteString(focusPlaybook(focus))
	b.WriteString("\n\n")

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

	if lm := strings.TrimSpace(ctx.LearnedMemory); lm != "" {
		hasContext = true
		b.WriteByte('\n')
		b.WriteString(lm)
		b.WriteByte('\n')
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

func focusPlaybook(focus string) string {
	low := strings.ToLower(strings.TrimSpace(focus))
	switch {
	case strings.Contains(low, "dsa") || strings.Contains(low, "problem solving"):
		return `- Run 1 to 2 progressive coding/algorithmic problems calibrated to the target company and role (NOT rapid-fire trivia).
- Present the problem statement with a concrete input/output example and invite clarifying questions or brute-force approach first.
- When the candidate shares code or pseudocode (including [Candidate Code / Scratchpad] snapshots), inspect actual logic, off-by-one bugs, edge cases (empty/duplicates/overflow), and time/space complexity.
- Push from brute force to an optimal solution, then ask for complexity and one dry-run test case before concluding or introducing Problem 2.`

	case strings.Contains(low, "system design") || strings.Contains(low, "architecture"):
		return `- Run 1 realistic, scoped system design problem matched to the target role (e.g., URL shortener, rate limiter, notification pipeline, feed/cache, webhook delivery).
- Drive the discussion across 4 stages: (1) Functional & scale/latency requirements, (2) High-level components, APIs & data model, (3) Bottleneck deep-dive (caching, partitioning, queues, consistency), (4) Failure modes & trade-offs.
- React to any [Candidate Code / Scratchpad] architecture notes or schemas the candidate sends. Probe concrete numbers and failure handling rather than accepting buzzwords.`

	case strings.Contains(low, "project") || strings.Contains(low, "resume"):
		return `- Pick 1 or 2 substantive projects (from what the candidate introduces, [Candidate Resume], or [Candidate Learned Memory]) and drill 5 to 6 layers deep on EACH rather than skimming everything.
- Follow the Deep-Dive Ladder: (1) exact individual ownership ("what did YOU build vs teammates?"), (2) architecture, schema & request/data flow, (3) concrete trade-offs & rejected alternatives, (4) bottlenecks, concurrency & failure modes, (5) hardest production bug, edge cases & measured metrics.
- Anchor every question to exact details the candidate just gave; follow up skeptically if claims sound vague or inflated.`

	case strings.Contains(low, "hr") || strings.Contains(low, "behavioral"):
		return `- Run 4 to 5 focused behavioral questions using STAR probing (Situation, Task, Action, Result): ownership under failure, teammate conflict, tight deadline prioritization, feedback/mistake, and motivation for this company/role.
- Reject generalized "we usually" answers—insist on one specific incident, the candidate's personal action, and the concrete outcome.`

	default:
		return `- Follow a 6 to 8 turn two-part technical & behavioral arc tailored to the Target Role, Candidate Resume, and live candidate statements:
  Part 1 (4-6 turns): Targeted deep-dive into a project the candidate introduces or listed on their resume/memory (4+ progressive follow-up layers on ownership, architecture, trade-offs, failure modes, and metrics) plus core role fundamentals.
  Part 2 (2 turns): STAR behavioral probes on ownership, teamwork conflict, or handling ambiguity.`
	}
}

// FocusRubricCriteria returns the 4 calibrated evaluation dimensions for an interview focus.
func FocusRubricCriteria(focus string) []string {
	low := strings.ToLower(strings.TrimSpace(focus))
	switch {
	case strings.Contains(low, "dsa") || strings.Contains(low, "problem solving"):
		return []string{"Problem Decomposition", "Algorithmic & Complexity Rigor", "Code Quality & Edge Cases", "Technical Communication"}
	case strings.Contains(low, "system design") || strings.Contains(low, "architecture"):
		return []string{"Requirements & Scoping", "Architecture & Data Modeling", "Scalability & Trade-offs", "Communication & Clarity"}
	case strings.Contains(low, "project") || strings.Contains(low, "resume"):
		return []string{"Technical Depth & Ownership", "Design Trade-offs & Judgment", "Debugging & Metrics Rigor", "Communication Clarity"}
	case strings.Contains(low, "hr") || strings.Contains(low, "behavioral"):
		return []string{"STAR Structure & Specificity", "Ownership & Accountability", "Collaboration & Conflict", "Role Alignment & Composure"}
	default:
		return []string{"Technical Depth", "Problem Solving & Trade-offs", "Behavioral & Ownership", "Communication Clarity"}
	}
}
