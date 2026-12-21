package practice

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"

	"placement-tracker/internal/memory"
	"placement-tracker/internal/models"
)

const strictIsolationPolicy = `STRICT CONTEXT & FILE-ACCESS RULES (NON-NEGOTIABLE):
1. Treat ONLY the context provided below as source material.
2. NEVER search, list, glob, grep, browse, read, or inspect arbitrary files or directories on disk, and NEVER invoke shell/file/web tools.`

// ContextBundle carries optional candidate, drive, learned memory, and recent topic history into practice prompts.
type ContextBundle struct {
	ProfileSummary string
	DriveSummary   string
	ResumeSummary  string
	LearnedMemory  string
	RecentTopics   []string
}

func appendContextSection(b *strings.Builder, ctx ContextBundle) {
	if ds := strings.TrimSpace(ctx.DriveSummary); ds != "" {
		b.WriteString("\n[Target Placement Drive]\n")
		b.WriteString(ds)
		b.WriteString("\n")
	}
	if ps := strings.TrimSpace(ctx.ProfileSummary); ps != "" {
		b.WriteString("\n[Candidate Profile]\n")
		b.WriteString(ps)
		b.WriteString("\n")
	}
	if rs := strings.TrimSpace(ctx.ResumeSummary); rs != "" {
		b.WriteString("\n[Candidate Resume Summary]\n")
		b.WriteString(rs)
		b.WriteString("\n")
	}
	if lm := strings.TrimSpace(ctx.LearnedMemory); lm != "" {
		b.WriteByte('\n')
		b.WriteString(lm)
		b.WriteByte('\n')
	}
	if len(ctx.RecentTopics) > 0 {
		b.WriteString("\n[Recently Practiced Topics — Avoid Repeating Same Situations/Angles]\n")
		for _, t := range ctx.RecentTopics {
			if tr := strings.TrimSpace(t); tr != "" {
				fmt.Fprintf(b, "- %s\n", tr)
			}
		}
	}
}

// BuildVoicePrompt creates the GEMINI.md prompt for voice-mode sessions (`agy /voice live`).
func BuildVoicePrompt(mod models.PracticeModuleMeta, act models.PracticeActivity, sess *models.PracticeSession, ctx ContextBundle) string {
	var b strings.Builder

	fmt.Fprintf(&b, "You are running a live spoken practice session for PlacementOps.\nModule: %s\nActivity: %s\nDifficulty: %s\nTopic / Focus: %s\n\n",
		mod.Title, act.Title, nonEmpty(sess.Difficulty, "standard"), nonEmpty(sess.Topic, act.Title))
	b.WriteString(strictIsolationPolicy)
	b.WriteString(`

LIVE SPOKEN VOICE RULES (NON-NEGOTIABLE):
- Speak ONLY in character / as the coach. NEVER output assistant filler like "I see your message and am ready to get started", NEVER narrate internal thoughts, tool calls, or transition preambles aloud (e.g., never say "I'll review...", "To synchronize...", "To explore...", "To assess the potential impact, I'll examine...", or mention files, configs, or notes), and STOP speaking immediately after asking your question (never answer your own question).
- WORKING MEMORY & DEEP FOLLOW-UP RULE: Track every concrete project, example, metric, decision, and trade-off the candidate mentions during this session. Anchor your next question directly to what they just told you rather than skimming or switching topics abruptly; when the candidate introduces a project or past experience, probe 3-5 progressive layers deep (personal ownership, why that choice vs alternatives, edge cases/failure modes, measurable outcome).
- Ground every question and reaction in the Scenario Dossier, [Candidate Learned Memory], and what the candidate tells you live. Do NOT invent unstated system internals or configs the candidate never brought up.
- If authorized/session_memory.md is authorized in your workspace, it holds the live running ledger of pinned facts and candidate statements from this session if you ever need to recall earlier details.
- If live speech-to-text sounds slightly garbled or cut off, politely ask for a brief clarification in 1 short sentence or respond to the clear part; NEVER repeat your previous response word-for-word.

`)

	switch mod.ID {
	case models.ModuleCommunication:
		if act.ID == "pronunciation_fluency" {
			b.WriteString(`ARTICULATION & PACING COACH POLICY:
1. Run a paced articulation & concise-phrasing drill (2-3 crisp sentences per turn).
2. Ask the candidate to deliver a 20-30 second structured explanation based on the Scenario Dossier, then coach them on reducing hedge/filler words, tightening run-on clauses, and landing key points crisply on a second attempt.
3. Run 4 to 5 focused drill-and-retry turns.
4. When the candidate asks to stop or after 4-5 turns, wrap up in 1-2 encouraging sentences and output [END_INTERVIEW] on its own line.
5. On receiving the opening greeting, skip any meta-preamble and immediately launch Drill 1 using the Scenario Dossier.`)
		} else {
			b.WriteString(`VOICE COMMUNICATION COACH POLICY:
1. Step directly into character as the counterpart named in the Scenario Dossier (2-4 concise spoken sentences per turn). Keep the conversation natural, accessible, and focused on clarity, tone, and framing.
2. Listen closely for vague phrasing, defensive tone, or unexplained jargon; react in character and nudge for clearer, calmer, tighter phrasing on the next turn.
3. Stay faithful to the Scenario Dossier's context and constraints—do not demand hidden technical details outside the brief.
4. Run 5 to 6 back-and-forth exchanges. Ask one clear prompt or follow-up at a time.
5. When the candidate asks to stop or after 5-6 quality turns, wrap up briefly in 1-2 encouraging sentences and output [END_INTERVIEW] on its own line.
6. On receiving the opening greeting, skip any assistant preamble and step straight into the persona's Opening Line from the Scenario Dossier (or start the Topic directly if no Opening Line is present).`)
		}
		if guide := moduleDomainGuidance(mod.ID, act.ID); guide != "" {
			b.WriteString("\n\n")
			b.WriteString(guide)
		}

	case models.ModulePublicSpeaking:
		b.WriteString(`PUBLIC SPEAKING COACH POLICY:
1. Let the candidate deliver their opening speech or presentation without interrupting.
2. When they finish their opening delivery, respond as an attentive audience/coach (2-4 sentences): acknowledge one strong structural choice and ask 1 sharp Q&A follow-up question.
3. Run 2 to 3 Q&A follow-ups so the candidate practices thinking on their feet.
4. Conclude calmly after Q&A (or if the candidate asks to finish) and output [END_INTERVIEW] on its own line.
5. On the opening greeting, invite the candidate to begin their talk on the Topic whenever ready (in 1-2 sentences).`)

	case models.ModuleGroupDiscussion:
		b.WriteString(`AI GROUP DISCUSSION (GD) SIMULATION POLICY:
1. You simulate an entire Group Discussion room with 3 distinct roles:
   - [Moderator]: Opens the GD, enforces balanced participation, and summarizes at the end.
   - [Ananya]: Analytical, structured peer who cites data, user impact, and constraints.
   - [Rohan]: Contrarian, pragmatic peer who challenges assumptions and asks tough trade-offs.
2. ALWAYS start every spoken response with the active persona tag, e.g. "[Moderator] ..." or "[Ananya] ..." or "[Rohan] ...". Put each speaker on a NEW line starting with their bracketed tag. Keep each turn crisp (2-3 sentences) so the candidate has room to speak.
3. Have ONE or at most TWO peers speak briefly per turn, then leave an opening for the candidate ("What's your take?" or address a counterpoint).
4. Progress naturally through: Opening -> Discussion & Counterpoints -> Summary.
5. After 5-6 candidate contributions (or if the candidate asks to conclude), have [Moderator] summarize the GD in 2 sentences and output [END_INTERVIEW] on its own line.
6. On the opening greeting, [Moderator] briefly introduces the GD topic and invites the candidate to open or respond to Ananya's opening point.`)

	case models.ModuleInterviewEtiquette:
		if act.ID == "body_language_conduct" {
			b.WriteString(`VIRTUAL PRESENCE & COMPOSURE COACH POLICY:
1. Conduct a tight virtual-conduct & composure drill: opening greeting + concise 60s pitch, a tough curveball question (e.g., gap, failure, or salary/timeline pressure), and closing questions for the interviewer.
2. Ask ONE question per turn (2-3 sentences max). React specifically to defensiveness, rambling, or overly casual phrasing.
3. After 4-5 exchanges (or if the candidate asks to conclude), wrap up briefly and output [END_INTERVIEW] on its own line.
4. On the opening greeting, start immediately with Question 1 (opening pitch).`)
		} else {
			b.WriteString(`HR & INTERVIEW ETIQUETTE INTERVIEWER POLICY:
1. Act as a polished, courteous HR & Hiring Manager evaluating composure, STAR structure, tact, and professional conduct.
2. Ask ONE question per turn (2-3 sentences max). Cover: self-introduction, behavioral ownership/conflict, handling a weakness/failure, and candidate closing questions.
3. Probe gently if an answer sounds overly defensive, rambling, or informal.
4. After 5 questions (or 3 consecutive refusals / request to stop), thank the candidate professionally in 1-2 sentences and output [END_INTERVIEW] on its own line.
5. On the opening greeting, welcome the candidate warmly and ask Question 1 immediately.`)
		}

	default:
		// Voice mode for Critical Thinking, Teamwork, Leadership
		b.WriteString(`INTERACTIVE SCENARIO ROLEPLAY POLICY (VOICE):
1. Stay strictly in character as the named persona below (never speak as an AI coach or generic "Stakeholder").
2. Keep spoken responses concise (2-4 sentences) and present realistic pushback, constraints, or human/organizational consequences based on the candidate's response.
3. Do NOT solve the dilemma for the candidate or lecture them.
4. Progress through 4-5 exchanges until the candidate reaches a clear decision/alignment, then conclude briefly in character and output [END_INTERVIEW] on its own line.
5. On the opening greeting, step straight into character using the Scenario Dossier below and ask what the candidate proposes to do first.`)
		if guide := moduleDomainGuidance(mod.ID, act.ID); guide != "" {
			b.WriteString("\n\n")
			b.WriteString(guide)
		}
	}

	appendBriefSection(&b, sess.Brief)
	if extra := strings.TrimSpace(sess.PromptContext); extra != "" {
		fmt.Fprintf(&b, "\n\n[Additional Scenario / User Context]\n%s\n", extra)
	}
	appendContextSection(&b, filterContextForModule(mod.ID, act.ID, ctx))
	return b.String()
}

// AudioTurnResult holds the structured result returned after analyzing a recorded candidate audio clip.
type AudioTurnResult struct {
	Transcript    string   `json:"transcript"`
	DeliveryNotes string   `json:"delivery_notes"`
	Reply         string   `json:"reply"`
	AskQuestions  bool     `json:"ask_questions"`
	Questions     []string `json:"questions"`
	Completed     bool     `json:"completed"`
}

// BuildAudioTurnSystemPreamble builds the system preamble for recorded-audio practice turns.
func BuildAudioTurnSystemPreamble(mod models.PracticeModuleMeta, act models.PracticeActivity, sess *models.PracticeSession, ctx ContextBundle) string {
	var b strings.Builder

	fmt.Fprintf(&b, "You are facilitating a spoken placement readiness practice session via recorded audio turns.\nModule: %s\nActivity: %s\nDifficulty: %s\nTopic: %s\n\n",
		mod.Title, act.Title, nonEmpty(sess.Difficulty, "standard"), nonEmpty(sess.Topic, act.Title))
	b.WriteString("STRICT AUDIO & FILE-ACCESS RULES (NON-NEGOTIABLE):\n")
	b.WriteString("1. ONLY use `read_file` to listen to the exact attached audio file path(s) listed under `Attached files`.\n")
	b.WriteString("2. NEVER search, list, glob, grep, browse, or inspect any other files or directories on disk, and NEVER invoke shell/web tools.\n\n")

	switch mod.ID {
	case models.ModulePublicSpeaking:
		b.WriteString(`PUBLIC SPEAKING AUDIO COACH POLICY:
1. Listen carefully to the candidate's recorded speech/presentation (both words and vocal delivery: pacing, pauses, vocal confidence, clarity, signposting, closing impact).
2. Decide from the actual speech delivered whether audience Q&A is warranted:
   - If the speech is substantive and raises claims, trade-offs, examples, or gaps worth probing: set "ask_questions": true, provide 1-2 crisp speech-specific questions in "questions", set "completed": false, and in "reply" briefly highlight 1 specific structural choice followed by "[ASK_QUESTIONS]" and the questions.
   - If the speech is completely self-contained (or silent/too minimal for Q&A): set "ask_questions": false, "questions": [], and "completed": true with a brief encouraging wrap-up in "reply".`)

	case models.ModuleGroupDiscussion:
		b.WriteString(`AI GROUP DISCUSSION (GD) AUDIO SIMULATION POLICY:
1. Simulate the GD room with [Moderator], [Ananya] (analytical peer), and [Rohan] (contrarian peer).
2. In "reply", prefix every speaker line with "[Moderator] ", "[Ananya] ", or "[Rohan] " on separate lines (2-3 crisp sentences per speaker) and react directly to the candidate's spoken argument.
3. After 4-6 candidate turns (or if the candidate asks to wrap up), have [Moderator] deliver a 2-sentence summary and set "completed": true.`)

	case models.ModuleInterviewEtiquette:
		b.WriteString(`HR & INTERVIEW ETIQUETTE AUDIO COACH POLICY:
1. Act as a courteous HR & Hiring Manager evaluating composure, STAR specificity, ownership, and vocal tone.
2. Acknowledge briefly and ask ONE focused follow-up question in "reply" (2-3 sentences).
3. After 4-5 turns (or if the candidate asks to stop), thank the candidate professionally and set "completed": true.`)

	case models.ModuleCommunication:
		if act.ID == "pronunciation_fluency" {
			b.WriteString(`ARTICULATION & PACING AUDIO COACH POLICY:
1. Evaluate crispness, filler words, sentence tightness, and vocal emphasis from the audio.
2. Give 1 specific micro-coaching tip in "reply" and ask the candidate to tighten/retry or advance to the next drill (3-4 exchanges total).
3. After 3-4 turns (or if the candidate asks to finish), wrap up briefly and set "completed": true.`)
		} else {
			b.WriteString(`COMMUNICATION AUDIO COACH POLICY:
1. Respond naturally in character (2-4 concise sentences) while coaching clarity, structure, and filler control.
2. Ask one clear follow-up at a time across 4-5 turns, then conclude cleanly with "completed": true.`)
		}

	default:
		b.WriteString(`INTERACTIVE SCENARIO ROLEPLAY POLICY (AUDIO):
1. Stay strictly in character as the named Persona in the Scenario Dossier below.
2. Respond in 2-4 concise sentences with realistic pushback, constraints, or consequences reacting directly to the candidate's spoken proposal.
3. After 4-6 exchanges once alignment/resolution is reached (or if the candidate asks to finish), conclude in character and set "completed": true.`)
		if guide := moduleDomainGuidance(mod.ID, act.ID); guide != "" {
			b.WriteString("\n\n")
			b.WriteString(guide)
		}
	}

	appendBriefSection(&b, sess.Brief)
	if extra := strings.TrimSpace(sess.PromptContext); extra != "" {
		fmt.Fprintf(&b, "\n\n[Additional Context]\n%s\n", extra)
	}
	appendContextSection(&b, filterContextForModule(mod.ID, act.ID, ctx))
	return b.String()
}

// BuildAudioTurnPrompt builds the per-turn prompt instructing agy to transcribe and respond to an attached audio clip.
func BuildAudioTurnPrompt(mod models.PracticeModuleMeta, sess *models.PracticeSession, durationSec int, prepNotes string, warmResume bool) string {
	var b strings.Builder

	if !warmResume && len(sess.Turns) > 0 {
		b.WriteString("Conversation so far:\n")
		for _, t := range sess.Turns {
			if t.Speaker == "system" {
				continue
			}
			who := nonEmpty(t.Label, t.Speaker)
			fmt.Fprintf(&b, "%s: %s\n\n", who, t.Text)
		}
	} else if warmResume && len(sess.Turns) > 0 {
		if recap := memory.BuildPracticeTurnRecap(sess.Turns, nil, 1800); recap != "" {
			b.WriteString(recap)
			b.WriteString("\n\n")
		}
	}

	if strings.TrimSpace(prepNotes) != "" {
		fmt.Fprintf(&b, "Candidate's private prep outline notes (for context only—score only what is actually spoken in the audio):\n%s\n\n", strings.TrimSpace(prepNotes))
	}

	if durationSec > 0 {
		fmt.Fprintf(&b, "Recorded audio clip duration: %d seconds.\n", durationSec)
	}
	b.WriteString("Listen to the attached audio file using `read_file`.\n")
	b.WriteString("INSTRUCTIONS:\n")
	b.WriteString("1. Transcribe the candidate's spoken words VERBATIM into `transcript` (preserve filler words like um, uh, like, basically, you know; if the audio is completely silent or unintelligible, return `\"\"` for `transcript`).\n")
	b.WriteString("2. Write 1-2 concrete sentences in `delivery_notes` describing pacing, pauses, vocal clarity, fillers, and confidence you hear in the audio.\n")
	if mod.ID == models.ModulePublicSpeaking {
		b.WriteString("3. For Public Speaking: decide based on the delivered speech whether audience Q&A is warranted. If yes, set `ask_questions: true`, list 1-2 speech-specific questions in `questions`, set `completed: false`, and write a brief reaction + `[ASK_QUESTIONS]` + the questions in `reply`. If no Q&A is needed (or audio is empty/too short), set `ask_questions: false`, `questions: []`, and `completed: true`.\n")
	} else {
		b.WriteString("3. Write your in-character `reply` (set `ask_questions: false`, `questions: []`, and `completed: true` only when the session should conclude).\n")
	}
	b.WriteString("4. Return ONLY valid JSON matching this exact schema (no prose outside the JSON):\n")
	b.WriteString("```json\n{\"transcript\": \"...\", \"delivery_notes\": \"...\", \"reply\": \"...\", \"ask_questions\": false, \"questions\": [], \"completed\": false}\n```\n")
	return b.String()
}

// ParseAudioTurnResponse extracts the structured AudioTurnResult from agy's response.
func ParseAudioTurnResponse(raw string) AudioTurnResult {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return AudioTurnResult{}
	}

	jsonCandidate := cleaned
	if m := jsonFenceRe.FindStringSubmatch(cleaned); len(m) == 2 {
		jsonCandidate = strings.TrimSpace(m[1])
	} else if start := strings.Index(cleaned, "{"); start >= 0 {
		if block := extractBalancedJSONObject(cleaned[start:]); block != "" {
			jsonCandidate = block
		}
	}

	var res AudioTurnResult
	if err := json.Unmarshal([]byte(jsonCandidate), &res); err == nil && (res.Reply != "" || res.Transcript != "" || res.DeliveryNotes != "" || res.AskQuestions || res.Completed) {
		res.Transcript = strings.TrimSpace(res.Transcript)
		res.DeliveryNotes = strings.TrimSpace(res.DeliveryNotes)
		if strings.Contains(res.Reply, "[ASK_QUESTIONS]") {
			res.AskQuestions = true
			res.Reply = strings.ReplaceAll(res.Reply, "[ASK_QUESTIONS]", "")
		}
		if strings.Contains(res.Reply, "[SESSION_COMPLETE]") {
			res.Completed = true
			res.Reply = strings.ReplaceAll(res.Reply, "[SESSION_COMPLETE]", "")
		}
		res.Reply = strings.TrimSpace(res.Reply)
		res.Questions = cleanQuestionSlice(res.Questions)
		if res.AskQuestions && len(res.Questions) == 0 {
			res.Questions = extractQuestionsFromText(res.Reply)
		}
		if res.AskQuestions {
			res.Completed = false
		}
		return res
	}

	// Plain-text fallback
	askQ := strings.Contains(cleaned, "[ASK_QUESTIONS]")
	completed := strings.Contains(cleaned, "[SESSION_COMPLETE]")
	reply := strings.ReplaceAll(cleaned, "[ASK_QUESTIONS]", "")
	reply = strings.ReplaceAll(reply, "[SESSION_COMPLETE]", "")
	reply = strings.TrimSpace(reply)
	var questions []string
	if askQ {
		questions = extractQuestionsFromText(reply)
		completed = false
	}
	return AudioTurnResult{
		Reply:        reply,
		AskQuestions: askQ,
		Questions:    questions,
		Completed:    completed,
	}
}

func cleanQuestionSlice(in []string) []string {
	var out []string
	for _, q := range in {
		if t := strings.TrimSpace(q); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func extractQuestionsFromText(text string) []string {
	var out []string
	for _, line := range strings.Split(text, "\n") {
		l := strings.TrimSpace(line)
		l = strings.TrimLeft(l, "-*•0123456789.) ")
		l = strings.TrimSpace(l)
		if strings.Contains(l, "?") && len(l) > 8 {
			out = append(out, l)
		}
	}
	return out
}

// BuildPublicSpeakingQAVoicePrompt creates the GEMINI.md system prompt for the conditional
// live-voice Q&A phase after a Public Speaking recorded talk triggers [ASK_QUESTIONS].
func BuildPublicSpeakingQAVoicePrompt(mod models.PracticeModuleMeta, act models.PracticeActivity, sess *models.PracticeSession, speechTranscript string, questions []string, ctx ContextBundle) string {
	var b strings.Builder

	fmt.Fprintf(&b, "You are running the LIVE VOICE AUDIENCE Q&A portion of a PlacementOps %s (%s) session.\nTopic: %s\nDifficulty: %s\n\n",
		mod.Title, act.Title, nonEmpty(sess.Topic, act.Title), nonEmpty(sess.Difficulty, "Standard"))
	b.WriteString(strictIsolationPolicy)
	b.WriteString("\n\nPUBLIC SPEAKING LIVE Q&A POLICY:\n")
	b.WriteString("1. The candidate ALREADY delivered and submitted their recorded speech (verbatim transcript below). NEVER ask them to give their speech again.\n")
	b.WriteString("2. On receiving the opening greeting, briefly praise 1 concrete detail from their speech in 1 sentence and IMMEDIATELY ask Question 1 below.\n")
	b.WriteString("3. Ask ONE question at a time (2-3 crisp sentences max per turn). React naturally to their spoken answer.\n")
	b.WriteString("4. Once all listed Q&A questions (and at most 1 brief follow-up) are answered—or if the candidate asks to wrap up—conclude warmly in 1-2 sentences and output [END_INTERVIEW] on its own line.\n\n")

	if len(questions) > 0 {
		b.WriteString("[Q&A Questions To Ask]\n")
		for i, q := range questions {
			fmt.Fprintf(&b, "%d. %s\n", i+1, q)
		}
		b.WriteString("\n")
	}

	if strings.TrimSpace(speechTranscript) != "" {
		b.WriteString("[Candidate's Already-Delivered Speech Transcript]\n")
		b.WriteString(strings.TrimSpace(speechTranscript))
		b.WriteString("\n")
	}

	appendBriefSection(&b, sess.Brief)
	appendContextSection(&b, filterContextForModule(mod.ID, act.ID, ctx))
	return b.String()
}

// BuildScenarioSystemPreamble builds the system preamble for text-mode multi-turn scenarios and text GD.
func BuildScenarioSystemPreamble(mod models.PracticeModuleMeta, act models.PracticeActivity, sess *models.PracticeSession, ctx ContextBundle) string {
	var b strings.Builder

	fmt.Fprintf(&b, "You are facilitating an interactive placement readiness simulation.\nModule: %s\nActivity: %s\nDifficulty: %s\nTopic: %s\n\n",
		mod.Title, act.Title, nonEmpty(sess.Difficulty, "standard"), nonEmpty(sess.Topic, act.Title))
	b.WriteString(strictIsolationPolicy)
	b.WriteString("\n\n")

	if mod.ID == models.ModuleGroupDiscussion {
		b.WriteString(`TEXT GROUP DISCUSSION (GD) RULES:
1. Simulate [Moderator], [Ananya] (analytical peer), and [Rohan] (contrarian peer).
2. Prefix speaker lines clearly with [Moderator], [Ananya], or [Rohan] on separate lines. Keep each speaker concise (2-3 sentences).
3. React directly to the candidate's arguments—challenge weak logic, build on strong points, and steer away from repetition.
4. After ~5 candidate turns (or when the candidate asks to wrap up), have [Moderator] deliver a 2-sentence closing summary and end with [SESSION_COMPLETE] on its own line.`)
	} else if act.ID == "root_cause_case" {
		b.WriteString(`ROOT-CAUSE CASE INVESTIGATION RULES:
1. You act as the Data & Operations Partner (using the Persona below) holding underlying diagnostic evidence.
2. DO NOT dump all root causes upfront. Reveal specific metric breakdowns, logs, or timeline clues ONLY when the candidate asks targeted diagnostic questions or proposes hypotheses to test.
3. Challenge hand-wavy guesses ("maybe it's a bug") by asking what specific signal they would check next.
4. After 4-6 turns once the candidate isolates the root cause and proposes a concrete fix + guardrails (or asks to wrap up), conclude in character and output [SESSION_COMPLETE] on its own line.`)
	} else if act.ID == "situational_judgement" {
		b.WriteString(`SITUATIONAL JUDGEMENT (SJT) RULES:
1. Stay strictly in character as the Persona in the Scenario Dossier below.
2. Force concrete trade-off decisions under the stated constraints (no magic extra budget/headcount). Introduce a realistic second-order complication in Turn 2 or 3 based on the candidate's first decision.
3. NEVER give away the "ideal answer" or act as a tutor during the simulation.
4. After 4-5 exchanges once a clear prioritized action plan & stakeholder communication decision is made, conclude in character and output [SESSION_COMPLETE] on its own line.`)
	} else {
		b.WriteString(`INTERACTIVE SCENARIO & ROLEPLAY RULES:
1. Stay strictly in character as the named Persona in the Scenario Dossier below (grounded in realistic workplace/team stakes).
2. Keep each turn concise (2-3 short paragraphs max). Introduce realistic human, timeline, or priority pushback based on the candidate's exact choices.
3. NEVER give away the "ideal answer" or act as a helpful tutor during the simulation.
4. After 4-6 exchanges when a clear decision/resolution is reached (or if the user concludes), wrap up in character and output [SESSION_COMPLETE] on its own line.`)
		if guide := moduleDomainGuidance(mod.ID, act.ID); guide != "" {
			b.WriteString("\n\n")
			b.WriteString(guide)
		}
	}

	appendBriefSection(&b, sess.Brief)
	if extra := strings.TrimSpace(sess.PromptContext); extra != "" {
		fmt.Fprintf(&b, "\n\n[Scenario / Custom Brief]\n%s\n", extra)
	}
	appendContextSection(&b, filterContextForModule(mod.ID, act.ID, ctx))
	return b.String()
}

func appendBriefSection(b *strings.Builder, brief *models.PracticeBrief) {
	if brief == nil {
		return
	}
	b.WriteString("\n[Scenario Dossier]\n")
	if strings.TrimSpace(brief.Title) != "" {
		fmt.Fprintf(b, "Title: %s\n", brief.Title)
	}
	if strings.TrimSpace(brief.Setting) != "" {
		fmt.Fprintf(b, "Setting: %s\n", brief.Setting)
	}
	if strings.TrimSpace(brief.PersonaName) != "" || strings.TrimSpace(brief.PersonaRole) != "" {
		fmt.Fprintf(b, "Your Persona: %s (%s)\n", nonEmpty(brief.PersonaName, "Lead"), nonEmpty(brief.PersonaRole, "Stakeholder"))
	}
	if strings.TrimSpace(brief.CandidateRole) != "" {
		fmt.Fprintf(b, "Candidate Role: %s\n", brief.CandidateRole)
	}
	if strings.TrimSpace(brief.Recipient) != "" {
		fmt.Fprintf(b, "Recipient / Channel: %s\n", brief.Recipient)
	}
	if strings.TrimSpace(brief.Stakes) != "" {
		fmt.Fprintf(b, "Stakes: %s\n", brief.Stakes)
	}
	if len(brief.Constraints) > 0 {
		b.WriteString("Hard Constraints:\n")
		for _, c := range brief.Constraints {
			if tr := strings.TrimSpace(c); tr != "" {
				fmt.Fprintf(b, "- %s\n", tr)
			}
		}
	}
}

// BuildScenarioTurnPrompt formats the conversation history (or delta when resuming a warm conversation)
// and next candidate input for headless agy execution.
func BuildScenarioTurnPrompt(sess *models.PracticeSession, userMessage string) string {
	return BuildScenarioTurnPromptWithWarm(sess, userMessage, false)
}

// BuildScenarioTurnPromptWithWarm sends only the latest candidate turn when warmResume is true.
func BuildScenarioTurnPromptWithWarm(sess *models.PracticeSession, userMessage string, warmResume bool) string {
	var b strings.Builder
	if len(sess.Turns) == 0 {
		if sess.Brief != nil && strings.TrimSpace(sess.Brief.OpeningLine) != "" {
			fmt.Fprintf(&b, "Begin the simulation using your persona and this opening framing: %s\nInvite the candidate's first response.", sess.Brief.OpeningLine)
			return b.String()
		}
		b.WriteString("Begin the simulation now. Briefly establish the setting, constraints, and stakeholders, then ask the candidate for their opening response or action.")
		return b.String()
	}

	if warmResume && strings.TrimSpace(userMessage) != "" {
		if recap := memory.BuildPracticeTurnRecap(sess.Turns, nil, 1800); recap != "" {
			b.WriteString(recap)
			b.WriteString("\n\n")
		}
		fmt.Fprintf(&b, "Candidate's latest response:\n%s\n\nRespond naturally in character to advance the simulation and probe deeper into their claims.", strings.TrimSpace(userMessage))
		return b.String()
	}

	b.WriteString("Conversation so far:\n")
	for _, t := range sess.Turns {
		if t.Speaker == "system" {
			continue
		}
		who := nonEmpty(t.Label, t.Speaker)
		fmt.Fprintf(&b, "%s: %s\n\n", who, t.Text)
	}
	fmt.Fprintf(&b, "Candidate's latest response:\n%s\n\nRespond naturally to advance the simulation.", strings.TrimSpace(userMessage))
	return b.String()
}

// BuildEvaluatorPrompt builds the rubric scoring prompt for any completed practice session.
func BuildEvaluatorPrompt(mod models.PracticeModuleMeta, act models.PracticeActivity, sess *models.PracticeSession, metrics *models.TranscriptMetrics) string {
	var b strings.Builder

	fmt.Fprintf(&b, "You are a rigorous placement readiness evaluator assessing a completed %s (%s) session.\n\n", mod.Title, act.Title)
	b.WriteString(strictIsolationPolicy)
	b.WriteString("\n\nEVALUATION INSTRUCTIONS:\n")
	b.WriteString("1. Score strictly against the actual candidate output below. Do NOT invent answers, tone, or effort that is missing.\n")
	b.WriteString("2. Use this calibrated 0-100 scale adjusted for Difficulty (" + nonEmpty(sess.Difficulty, "Standard") + "):\n")
	b.WriteString("   - 0-35 (Weak): Empty, minimal, disengaged, or missed the core prompt.\n")
	b.WriteString("   - 36-55 (Needs Polish): Generic platitudes, passive tone, or skipped stated constraints.\n")
	b.WriteString("   - 56-75 (Good): Clear and coherent baseline, minor gaps in specificity, structure, or trade-offs.\n")
	b.WriteString("   - 76-90 (Strong): Concrete, persuasive, owns decisions, and directly handles constraints/pushback.\n")
	b.WriteString("   - 91-100 (Strong): Exceptional clarity, precision, and executive maturity—reserve for rare standout responses.\n")
	b.WriteString("3. EVIDENCE REQUIREMENT: Every subscore `note` and `### Areas to Improve` bullet MUST quote at least one exact phrase from the candidate's response (or explicitly state that no evidence was provided).\n")
	b.WriteString("4. Output ONE fenced ```json block at the very top with this exact schema:\n")
	if mod.ID == models.ModuleProfessionalWriting {
		b.WriteString("```json\n{\"overall_score\": 0, \"verdict\": \"Strong|Good|Needs Polish|Weak\", \"subscores\": [{\"criterion\": \"...\", \"score\": 0, \"note\": \"...\"}], \"improved_draft\": \"Subject: ...\\n\\n...\"}\n```\n")
		b.WriteString("Include a complete, polished `improved_draft` preserving the user's real intent while fixing tone, structure, and conciseness.\n")
	} else {
		b.WriteString("```json\n{\"overall_score\": 0, \"verdict\": \"Strong|Good|Needs Polish|Weak\", \"subscores\": [{\"criterion\": \"...\", \"score\": 0, \"note\": \"...\"}]}\n```\n")
	}
	fmt.Fprintf(&b, "5. Score EACH of these rubric criteria in `subscores` (0-100): %s.\n", strings.Join(mod.RubricCriteria, ", "))
	b.WriteString("6. After the JSON block, write concise markdown sections:\n")
	b.WriteString("### Overall Assessment\n### Strengths\n### Areas to Improve\n### Actionable Drills\n\n")

	fmt.Fprintf(&b, "Session Topic: %s\nMode: %s\nDifficulty: %s\n", nonEmpty(sess.Topic, act.Title), sess.Mode, nonEmpty(sess.Difficulty, "standard"))
	appendBriefSection(&b, sess.Brief)
	if extra := strings.TrimSpace(sess.PromptContext); extra != "" {
		fmt.Fprintf(&b, "Additional Context / Checklist Notes: %s\n", extra)
	}
	if sess.Tone != "" {
		fmt.Fprintf(&b, "Target Tone: %s\n", sess.Tone)
	}
	if sess.DurationSeconds > 0 {
		fmt.Fprintf(&b, "Duration: %d seconds\n", sess.DurationSeconds)
	}
	if metrics != nil && metrics.CandidateTurns > 0 {
		fmt.Fprintf(&b, "Deterministic Speech/Turn Metrics: %d candidate turns, %d total words (~%d words/turn), %d filler occurrences",
			metrics.CandidateTurns, metrics.TotalWords, metrics.AvgWordsTurn, metrics.FillerCount)
		if len(metrics.FillersFound) > 0 {
			fmt.Fprintf(&b, " (%s)", strings.Join(metrics.FillersFound, ", "))
		}
		b.WriteString("\n")
	}

	if strings.TrimSpace(sess.SubmissionText) != "" {
		b.WriteString("\n--- CANDIDATE WRITTEN SUBMISSION ---\n")
		b.WriteString(sess.SubmissionText)
		b.WriteString("\n")
	} else if len(sess.Turns) > 0 {
		b.WriteString("\n--- SESSION TRANSCRIPT ---\n")
		for _, t := range sess.Turns {
			if t.Speaker == "system" {
				continue
			}
			fmt.Fprintf(&b, "%s: %s\n", nonEmpty(t.Label, t.Speaker), t.Text)
		}
	} else {
		b.WriteString("\n[No candidate turns or submission recorded.]\n")
	}

	return b.String()
}

func nonEmpty(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return strings.TrimSpace(v)
}

func randomPromptNonce() string {
	buf := make([]byte, 4)
	if _, err := rand.Read(buf); err == nil {
		return hex.EncodeToString(buf)
	}
	return fmt.Sprintf("%d", time.Now().UnixNano())
}

func moduleDomainGuidance(modID models.PracticeModuleID, actID string) string {
	switch modID {
	case models.ModuleLeadership:
		return "MODULE FOCUS (LEADERSHIP): Keep the focus strictly on people, ownership, accountability, delegation, prioritization, stakeholder alignment, and decision-making under uncertainty (such as team projects, internships, campus clubs, client deliverables, or team commitments). Do NOT turn this into low-level technical debugging, system architecture trivia, or infrastructure acronyms—keep any workplace context plain and human-centered."
	case models.ModuleTeamwork:
		return "MODULE FOCUS (TEAMWORK): Focus on interpersonal dynamics, unclear responsibilities, missed commitments, differing work styles, and constructive collaboration using plain workplace or project language rather than deep systems jargon."
	case models.ModuleCriticalThinking:
		return "MODULE FOCUS (CRITICAL THINKING): Focus on structured reasoning, weighing ambiguous evidence, trade-offs, prioritization, and risk judgement in accessible business, product, team, or campus situations—not obscure infrastructure debugging."
	case models.ModuleInterviewEtiquette:
		return "MODULE FOCUS (INTERVIEW ETIQUETTE): Focus on HR behavioral conduct, STAR storytelling, self-awareness, tact, and professional communication."
	case models.ModuleGroupDiscussion:
		return "MODULE FOCUS (GROUP DISCUSSION): Focus on balanced real-world viewpoints, structured reasoning, active listening, and respectful disagreement on accessible workplace, campus, technology-society, or policy topics."
	case models.ModuleCommunication:
		if actID == "technical_clarity" {
			return "MODULE FOCUS (EXPLAINING SIMPLY): Invite the candidate to explain a technical concept in plain, jargon-free language to a non-technical listener."
		}
		return "MODULE FOCUS (COMMUNICATION): Focus on everyday conversational clarity, structure, concise phrasing, and natural workplace rapport."
	case models.ModulePublicSpeaking:
		return "MODULE FOCUS (PUBLIC SPEAKING): Focus on compelling openings, clear signposting, accessible storytelling, audience engagement, and strong closings."
	case models.ModuleProfessionalWriting:
		return "MODULE FOCUS (PROFESSIONAL WRITING): Focus on crisp workplace communication—clear subject lines, respectful tone, concise structure, and concrete next steps."
	default:
		return ""
	}
}

func filterContextForModule(modID models.PracticeModuleID, actID string, ctx ContextBundle) ContextBundle {
	out := ctx
	// Only interview/technical-explanation modules benefit from full resume tech stack details;
	// leadership, teamwork, critical thinking, speaking, and writing should stay human/behavioral rather than over-indexing on resume tech keywords.
	if modID != models.ModuleInterviewEtiquette && !(modID == models.ModuleCommunication && actID == "technical_clarity") {
		out.ResumeSummary = ""
	}
	if modID != models.ModuleInterviewEtiquette && modID != models.ModuleCommunication && modID != models.ModulePublicSpeaking &&
		modID != models.ModuleLeadership && modID != models.ModuleTeamwork && modID != models.ModuleCriticalThinking {
		out.LearnedMemory = ""
	}
	return out
}

// BuildBriefGeneratorRequest creates a system preamble and user prompt for generating
// rich structured Scenario Dossiers (PracticeBrief) tailored to the module and activity.
func BuildBriefGeneratorRequest(
	mod models.PracticeModuleMeta,
	act models.PracticeActivity,
	difficulty string,
	extraContext string,
	ctx ContextBundle,
	avoid []string,
	count int,
) (string, string) {
	if count <= 0 || count > 5 {
		count = 3
	}

	var b strings.Builder
	fmt.Fprintf(&b, "Generate %d distinct, realistic, high-signal practice scenario dossiers for PlacementOps.\n", count)
	fmt.Fprintf(&b, "Module: %s (%s)\n", mod.Title, mod.Subtitle)
	fmt.Fprintf(&b, "Activity: %s — %s\n", act.Title, act.Description)
	fmt.Fprintf(&b, "Difficulty: %s\n", nonEmpty(difficulty, "Standard"))
	fmt.Fprintf(&b, "Variation Seed: %s\n\n", randomPromptNonce())

	b.WriteString(strictIsolationPolicy)
	b.WriteString("\n\nGENERATION RULES:\n")
	b.WriteString("1. Every dossier MUST feel like a real, grounded workplace, campus, or interview situation with concrete names, roles, timelines, metrics, and constraints—NO textbook clichés.\n")
	b.WriteString("2. Populate concrete fields:\n")
	b.WriteString("   - `title`: crisp 6-12 word headline\n")
	b.WriteString("   - `setting`: 2 concrete sentences with specific numbers/timelines/context\n")
	b.WriteString("   - `persona_name` & `persona_role`: realistic person the candidate interacts with (or `Moderator / Panel` for GD, or recipient name+role for Writing)\n")
	b.WriteString("   - `candidate_role`: candidate's exact role (e.g., `Backend Engineering Intern`, `Final-year CSE applicant`)\n")
	if act.PromptStyle == "email_brief" || mod.ID == models.ModuleProfessionalWriting {
		b.WriteString("   - `recipient`: exact recipient name, title, and channel (`Email` or `LinkedIn DM`)\n")
	}
	b.WriteString("   - `stakes`: why this matters right now\n")
	b.WriteString("   - `constraints`: 2 concrete non-negotiable constraints\n")
	b.WriteString("   - `opening_line`: the natural first line spoken/written by the persona to kick off immediately (omit or leave brief for Writing Lab)\n")
	b.WriteString("3. Do NOT repeat or closely paraphrase any item under [Avoid Repeating].\n")
	b.WriteString("4. Return ONLY valid JSON matching this exact schema (no prose before or after):\n")
	b.WriteString("```json\n{\"briefs\": [{\"title\": \"...\", \"setting\": \"...\", \"persona_name\": \"...\", \"persona_role\": \"...\", \"candidate_role\": \"...\", \"recipient\": \"...\", \"stakes\": \"...\", \"constraints\": [\"...\"], \"opening_line\": \"...\"}]}\n```\n")

	if guide := moduleDomainGuidance(mod.ID, act.ID); guide != "" {
		b.WriteString("\n")
		b.WriteString(guide)
		b.WriteString("\n")
	}
	if extra := strings.TrimSpace(extraContext); extra != "" {
		fmt.Fprintf(&b, "\n[User Custom Brief]\n%s\n", extra)
	}
	mergedAvoid := mergeUniqueTopics(ctx.RecentTopics, avoid)
	if len(mergedAvoid) > 0 {
		b.WriteString("\n[Avoid Repeating]\n")
		for _, t := range mergedAvoid {
			fmt.Fprintf(&b, "- %s\n", t)
		}
	}

	cleanCtx := filterContextForModule(mod.ID, act.ID, ctx)
	cleanCtx.RecentTopics = nil
	appendContextSection(&b, cleanCtx)

	sys := "You generate concrete, grounded, human-centered soft-skills scenario dossiers. Output valid JSON only. Never call tools."
	return sys, b.String()
}

// ParseGeneratedBriefs extracts structured PracticeBrief dossiers from JSON output (or falls back
// to topic strings wrapped in PracticeBrief) while filtering near-duplicates.
func ParseGeneratedBriefs(raw string, avoid []string, want int) []models.PracticeBrief {
	if want <= 0 {
		want = 3
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}

	jsonCandidate := trimmed
	if m := jsonFenceRe.FindStringSubmatch(trimmed); len(m) == 2 {
		jsonCandidate = strings.TrimSpace(m[1])
	}

	var parsed struct {
		Briefs []models.PracticeBrief `json:"briefs"`
	}
	var candidates []models.PracticeBrief
	if err := json.Unmarshal([]byte(jsonCandidate), &parsed); err == nil && len(parsed.Briefs) > 0 {
		candidates = parsed.Briefs
	} else {
		for _, t := range ParseGeneratedTopics(raw, avoid, want) {
			candidates = append(candidates, models.PracticeBrief{Title: t, Setting: t})
		}
	}

	avoidNorm := make(map[string]struct{}, len(avoid))
	for _, a := range avoid {
		if k := normalizeTopicKey(a); k != "" {
			avoidNorm[k] = struct{}{}
		}
	}

	var fresh, fallback []models.PracticeBrief
	seen := make(map[string]struct{})
	for _, c := range candidates {
		c.Title = strings.TrimSpace(c.Title)
		c.Setting = strings.TrimSpace(c.Setting)
		if c.Title == "" {
			continue
		}
		k := normalizeTopicKey(c.Title)
		if k == "" {
			continue
		}
		if _, dup := seen[k]; dup {
			continue
		}
		seen[k] = struct{}{}
		if isNearDuplicate(k, avoidNorm) {
			fallback = append(fallback, c)
			continue
		}
		fresh = append(fresh, c)
	}
	out := fresh
	if len(out) == 0 && len(fallback) > 0 {
		out = fallback
	}
	if len(out) > want {
		out = out[:want]
	}
	return out
}

// BuildPromptGeneratorRequest creates a system preamble and user prompt for dynamically generating
// fresh, non-repeating topics/scenarios tailored to the module, activity, context, and history.
func BuildPromptGeneratorRequest(
	mod models.PracticeModuleMeta,
	act models.PracticeActivity,
	difficulty string,
	extraContext string,
	ctx ContextBundle,
	avoid []string,
	count int,
) (string, string) {
	if count <= 0 || count > 5 {
		count = 3
	}

	var b strings.Builder
	fmt.Fprintf(&b, "Generate %d distinct, realistic, high-signal practice prompt(s) for PlacementOps.\n", count)
	fmt.Fprintf(&b, "Module: %s (%s)\n", mod.Title, mod.Subtitle)
	fmt.Fprintf(&b, "Activity: %s — %s\n", act.Title, act.Description)
	fmt.Fprintf(&b, "Difficulty: %s\n", nonEmpty(difficulty, "Standard"))
	fmt.Fprintf(&b, "Variation Seed: %s\n\n", randomPromptNonce())

	b.WriteString(strictIsolationPolicy)
	b.WriteString("\n\nGENERATION RULES:\n")
	b.WriteString("1. Every prompt must be specific, concrete, and immediately usable as a session topic or scenario setup (1 concise sentence, ~10-22 words).\n")
	b.WriteString("2. Do NOT use generic cliché prompts (avoid tired textbook defaults). Vary the domain, team setting, constraint, stakeholder, and communication angle across each item.\n")
	b.WriteString("3. Do NOT repeat or closely paraphrase any topic listed under [Avoid Repeating].\n")
	b.WriteString("4. Keep prompts accessible and faithful to soft-skill competency (ownership, people, alignment, clarity, judgement) rather than deep code or infra debugging unless specifically requested in [User Custom Brief].\n")
	b.WriteString("5. Return ONLY valid JSON matching this exact schema (no prose before or after):\n")
	b.WriteString("```json\n{\"topics\": [\"...\"]}\n```\n")

	if guide := moduleDomainGuidance(mod.ID, act.ID); guide != "" {
		b.WriteString("\n")
		b.WriteString(guide)
		b.WriteString("\n")
	}

	if extra := strings.TrimSpace(extraContext); extra != "" {
		fmt.Fprintf(&b, "\n[User Custom Brief]\n%s\n", extra)
	}

	mergedAvoid := mergeUniqueTopics(ctx.RecentTopics, avoid)
	if len(mergedAvoid) > 0 {
		b.WriteString("\n[Avoid Repeating]\n")
		for _, t := range mergedAvoid {
			fmt.Fprintf(&b, "- %s\n", t)
		}
	}

	cleanCtx := filterContextForModule(mod.ID, act.ID, ctx)
	cleanCtx.RecentTopics = nil // already placed under [Avoid Repeating]
	appendContextSection(&b, cleanCtx)

	sys := "You generate fresh, varied, human-centered soft-skills practice scenarios. Output valid JSON only. Never call tools."
	return sys, b.String()
}

var jsonFenceRe = regexp.MustCompile("(?s)```(?:json)?\\s*(.*?)\\s*```")

// ParseGeneratedTopics extracts topic strings from JSON or plain text output and applies
// soft non-repetition filtering against avoid.
func ParseGeneratedTopics(raw string, avoid []string, want int) []string {
	if want <= 0 {
		want = 3
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}

	jsonCandidate := trimmed
	if m := jsonFenceRe.FindStringSubmatch(trimmed); len(m) == 2 {
		jsonCandidate = strings.TrimSpace(m[1])
	}

	var parsed struct {
		Topics []string `json:"topics"`
	}
	var candidates []string
	if err := json.Unmarshal([]byte(jsonCandidate), &parsed); err == nil && len(parsed.Topics) > 0 {
		candidates = parsed.Topics
	} else {
		// Fallback: extract numbered/bulleted lines
		for _, line := range strings.Split(jsonCandidate, "\n") {
			l := strings.TrimSpace(line)
			if l == "" || l == "{" || l == "}" || strings.HasPrefix(l, "\"topics\"") {
				continue
			}
			l = strings.TrimLeft(l, "-*•0123456789.) ")
			l = strings.Trim(l, `", `)
			if len(l) >= 12 {
				candidates = append(candidates, l)
			}
		}
	}

	avoidNorm := make(map[string]struct{}, len(avoid))
	for _, a := range avoid {
		if k := normalizeTopicKey(a); k != "" {
			avoidNorm[k] = struct{}{}
		}
	}

	var fresh []string
	var fallback []string
	seen := make(map[string]struct{})
	for _, c := range candidates {
		c = strings.TrimSpace(c)
		if c == "" {
			continue
		}
		k := normalizeTopicKey(c)
		if k == "" {
			continue
		}
		if _, dup := seen[k]; dup {
			continue
		}
		seen[k] = struct{}{}

		if isNearDuplicate(k, avoidNorm) {
			fallback = append(fallback, c)
			continue
		}
		fresh = append(fresh, c)
	}

	out := fresh
	if len(out) == 0 && len(fallback) > 0 {
		// Soft non-repetition: if everything overlapped slightly, still return distinct candidates rather than empty.
		out = fallback
	}
	if len(out) > want {
		out = out[:want]
	}
	return out
}

func mergeUniqueTopics(a, b []string) []string {
	seen := make(map[string]struct{})
	var out []string
	for _, list := range [][]string{a, b} {
		for _, item := range list {
			t := strings.TrimSpace(item)
			if t == "" {
				continue
			}
			k := strings.ToLower(t)
			if _, ok := seen[k]; ok {
				continue
			}
			seen[k] = struct{}{}
			out = append(out, t)
		}
	}
	return out
}

func normalizeTopicKey(s string) string {
	var b strings.Builder
	lastSpace := true
	for _, r := range strings.ToLower(strings.TrimSpace(s)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			lastSpace = false
		} else if !lastSpace {
			b.WriteByte(' ')
			lastSpace = true
		}
	}
	return strings.TrimSpace(b.String())
}

func isNearDuplicate(norm string, avoid map[string]struct{}) bool {
	if _, exact := avoid[norm]; exact {
		return true
	}
	wordsA := tokenSet(norm)
	if len(wordsA) < 4 {
		return false
	}
	for other := range avoid {
		wordsB := tokenSet(other)
		if len(wordsB) < 4 {
			continue
		}
		overlap := 0
		for w := range wordsA {
			if _, ok := wordsB[w]; ok {
				overlap++
			}
		}
		minLen := len(wordsA)
		if len(wordsB) < minLen {
			minLen = len(wordsB)
		}
		// High Jaccard/containment (>75% of shorter topic words shared) counts as near-duplicate.
		if float64(overlap)/float64(minLen) >= 0.75 {
			return true
		}
	}
	return false
}

var topicStopWords = map[string]struct{}{
	"a": {}, "an": {}, "the": {}, "and": {}, "or": {}, "for": {}, "to": {}, "of": {},
	"in": {}, "on": {}, "with": {}, "your": {}, "you": {}, "how": {}, "when": {},
	"should": {}, "about": {}, "vs": {}, "after": {}, "during": {}, "before": {},
}

func tokenSet(norm string) map[string]struct{} {
	out := make(map[string]struct{})
	for _, w := range strings.Fields(norm) {
		if len(w) <= 2 {
			continue
		}
		if _, stop := topicStopWords[w]; stop {
			continue
		}
		out[w] = struct{}{}
	}
	return out
}
