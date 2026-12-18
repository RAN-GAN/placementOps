package interview

import (
	"regexp"
	"strings"
	"time"
	"unicode"

	"placement-tracker/internal/models"
)

const endInterviewMarker = "[END_INTERVIEW]"

var (
	slashMenuLineRe  = regexp.MustCompile(`^/[a-zA-Z0-9:_-]+(?:\s{2,}.+|[─━═]{4,}.*)$`)
	moreItemsLineRe  = regexp.MustCompile(`^[↓↑]\s+\d+\s+more$`)
	resumeCmdLineRe  = regexp.MustCompile(`(?i)agy\s+--conversation=[a-z0-9-]+`)
	thinkingTimerRe  = regexp.MustCompile(`^.+\.\.\.\s+\d+s$`)
	leadingRuleRe    = regexp.MustCompile(`^[─━═│┃┌┐└┘ ]{3,}([>❯]\s.*)$`)
	voiceNarrationRe     = regexp.MustCompile(`(?i)^(?:to\s+[a-z0-9 ,'"/-]+,\s*(?:i'll|i will)\s+(?:analyze|evaluate|examine|look|review|note|check|explore|verify|investigate|assess|consider|discuss)\b|(?:i'll|i will)\s+(?:analyze|evaluate|examine|look\s+(?:deeper\s+)?(?:into|at)|review|note|check|explore|verify|investigate|assess|consider|discuss)\s+(?:the|your|this|how)\b)`)
	voiceAssistantMetaRe = regexp.MustCompile(`(?i)^i\s+see\s+your\s+message\b`)
)

// transcriptParser extracts deduplicated candidate ("You") and interviewer turns
// using a 2D VT screen buffer plus suffix-aligned turn diffing.
type transcriptParser struct {
	screen             *vtScreen
	active             bool
	expectingAutoStart bool
	preVoiceLines      map[string]bool
	nextSeq            int
	committed          []models.InterviewTurn
	dialog             []dialogEntry
	rawLines           []string
	rawSeen            map[string]bool
}

type dialogEntry struct {
	committedIdx int
	turn         models.InterviewTurn
}

func newTranscriptParser() *transcriptParser {
	return &transcriptParser{
		screen:        newVTScreen(defaultPTYRows, defaultPTYCols),
		preVoiceLines: map[string]bool{},
		rawSeen:       map[string]bool{},
	}
}

func (p *transcriptParser) resize(cols, rows int) {
	if p.screen != nil {
		p.screen.resize(cols, rows)
	}
}

func (p *transcriptParser) setExpectingAutoStart(v bool) {
	p.expectingAutoStart = v
}

func (p *transcriptParser) setActive(active bool) {
	p.active = active
	if active && p.screen != nil {
		// Snapshot everything rendered before voice_live started (logo, initial
		// prompt, resume/profile echo) so it is never parsed as live dialog.
		for _, l := range p.screen.lines() {
			if cleaned := cleanLineText(l); cleaned != "" {
				p.preVoiceLines[cleaned] = true
			}
		}
	}
}

func (p *transcriptParser) appendExplicit(turn models.InterviewTurn) models.InterviewTurn {
	turn.Text = strings.TrimSpace(strings.ReplaceAll(turn.Text, endInterviewMarker, ""))
	if turn.Text == "" {
		return turn
	}
	if turn.Timestamp == 0 {
		turn.Timestamp = time.Now().UnixMilli()
	}
	p.nextSeq++
	turn.Seq = p.nextSeq
	p.committed = append(p.committed, turn)
	if turn.Speaker == "candidate" || turn.Speaker == "interviewer" {
		p.dialog = append(p.dialog, dialogEntry{
			committedIdx: len(p.committed) - 1,
			turn:         turn,
		})
	}
	return turn
}

func (p *transcriptParser) feedRaw(raw []byte) (emitted []models.InterviewTurn, endRequested bool) {
	p.screen.feed(raw)

	if !p.active {
		return nil, false
	}

	lines := p.screen.linesWithBlanks()
	contentLines := p.extractConversationLines(lines)
	if len(contentLines) == 0 {
		return nil, false
	}

	cols := defaultPTYCols
	if p.screen != nil && p.screen.cols > 0 {
		cols = p.screen.cols
	}
	parsed, foundEnd := parseScreenTurns(contentLines, cols)
	if foundEnd {
		endRequested = true
	}

	supersededIntro := false
	for i := range parsed {
		if parsed[i].Speaker == "interviewer" {
			cleaned, sup := dedupInterviewerText(parsed[i].Text)
			parsed[i].Text = cleaned
			if sup && i == len(parsed)-1 {
				supersededIntro = true
			}
		}
	}

	filtered := make([]models.InterviewTurn, 0, len(parsed))
	for _, pt := range parsed {
		if strings.TrimSpace(pt.Text) != "" {
			filtered = append(filtered, pt)
		}
	}
	parsed = filtered

	for _, l := range contentLines {
		cleaned := cleanLineText(strings.ReplaceAll(l, endInterviewMarker, ""))
		if cleaned != "" && !p.rawSeen[cleaned] {
			p.rawSeen[cleaned] = true
			p.rawLines = append(p.rawLines, cleaned)
			if len(p.rawLines) > 2000 {
				p.rawLines = p.rawLines[len(p.rawLines)-2000:]
			}
		}
	}

	if len(parsed) == 0 {
		return nil, endRequested
	}

	emitted = p.reconcileDialog(parsed, supersededIntro)
	return emitted, endRequested
}

func (p *transcriptParser) reconcileDialog(parsed []models.InterviewTurn, supersededLast bool) []models.InterviewTurn {
	now := time.Now().UnixMilli()
	var emitted []models.InterviewTurn

	if len(p.dialog) == 0 {
		for _, pt := range collapseDuplicateParsedPrefix(parsed) {
			pt.Timestamp = now
			emitted = append(emitted, p.appendExplicit(pt))
		}
		return emitted
	}

	parsed = collapseDuplicateParsedPrefix(parsed)

	startSearch := 0
	if len(p.dialog) > 20 {
		startSearch = len(p.dialog) - 20
	}

	// Prefer the latest contiguous alignment in p.dialog so repeated phrases
	// from scrollback/redraws never anchor on an earlier occurrence and re-emit history.
	alignedAt := -1
	for dIdx := len(p.dialog) - 1; dIdx >= startSearch; dIdx-- {
		if turnsMatchForAlign(p.dialog[dIdx].turn, parsed[0]) {
			ok := true
			overlap := len(p.dialog) - dIdx
			if len(parsed) < overlap {
				overlap = len(parsed)
			}
			for k := 1; k < overlap; k++ {
				allowReplace := supersededLast && dIdx+k == len(p.dialog)-1 &&
					p.dialog[dIdx+k].turn.Speaker == "interviewer" && parsed[k].Speaker == "interviewer"
				if !allowReplace && !turnsCompatible(p.dialog[dIdx+k].turn, parsed[k]) {
					ok = false
					break
				}
			}
			if ok {
				alignedAt = dIdx
				break
			}
		}
	}

	if alignedAt < 0 {
		if supersededLast && len(parsed) > 0 && p.dialog[len(p.dialog)-1].turn.Speaker == "interviewer" && parsed[0].Speaker == "interviewer" {
			dIdx := len(p.dialog) - 1
			updated := p.dialog[dIdx].turn
			updated.Text = parsed[0].Text
			updated.Timestamp = now
			p.dialog[dIdx].turn = updated
			p.committed[p.dialog[dIdx].committedIdx] = updated
			emitted = append(emitted, updated)
			for _, pt := range parsed[1:] {
				pt.Timestamp = now
				emitted = append(emitted, p.appendExplicit(pt))
			}
			return emitted
		}

		// Anchor on the latest matching turn in parsed against recent p.dialog
		// (scanning backward) so a vanished/edited intermediate turn never causes
		// the entire visible conversation history to be re-appended.
		anchorPIdx := -1
		anchorDIdx := -1
		for pIdx := len(parsed) - 1; pIdx >= 0; pIdx-- {
			for dIdx := len(p.dialog) - 1; dIdx >= startSearch; dIdx-- {
				if !turnsMatchForAlign(p.dialog[dIdx].turn, parsed[pIdx]) {
					continue
				}
				pairMatch := pIdx > 0 && dIdx > 0 && turnsMatchForAlign(p.dialog[dIdx-1].turn, parsed[pIdx-1])
				strongSingle := len(parsed[pIdx].Text) >= 16 || dIdx == len(p.dialog)-1
				if pairMatch || strongSingle {
					anchorPIdx = pIdx
					anchorDIdx = dIdx
					break
				}
			}
			if anchorPIdx >= 0 {
				break
			}
		}
		if anchorPIdx >= 0 {
			existing := p.dialog[anchorDIdx].turn
			pt := parsed[anchorPIdx]
			if !isSameNoteTurn(existing, pt) && pt.Text != existing.Text && pt.Speaker == existing.Speaker {
				allowReplace := supersededLast && anchorDIdx == len(p.dialog)-1 && existing.Speaker == "interviewer"
				if allowReplace || len(pt.Text) >= len(existing.Text) {
					updated := existing
					updated.Text = pt.Text
					updated.Timestamp = now
					p.dialog[anchorDIdx].turn = updated
					p.committed[p.dialog[anchorDIdx].committedIdx] = updated
					emitted = append(emitted, updated)
				}
			}
			for _, nextPt := range parsed[anchorPIdx+1:] {
				nextPt.Timestamp = now
				emitted = append(emitted, p.appendExplicit(nextPt))
			}
			return emitted
		}

		for _, pt := range parsed {
			pt.Timestamp = now
			emitted = append(emitted, p.appendExplicit(pt))
		}
		return emitted
	}

	for k, pt := range parsed {
		dIdx := alignedAt + k
		if dIdx < len(p.dialog) {
			existing := p.dialog[dIdx].turn
			if isSameNoteTurn(existing, pt) {
				continue
			}
			allowReplace := supersededLast && dIdx == len(p.dialog)-1 &&
				existing.Speaker == "interviewer" && pt.Speaker == "interviewer"
			if pt.Text != existing.Text && pt.Speaker == existing.Speaker {
				if allowReplace || len(pt.Text) >= len(existing.Text) || dIdx == len(p.dialog)-1 {
					updated := existing
					updated.Text = pt.Text
					updated.Timestamp = now
					p.dialog[dIdx].turn = updated
					p.committed[p.dialog[dIdx].committedIdx] = updated
					emitted = append(emitted, updated)
				}
			}
			continue
		}
		pt.Timestamp = now
		emitted = append(emitted, p.appendExplicit(pt))
	}

	return emitted
}

func collapseDuplicateParsedPrefix(parsed []models.InterviewTurn) []models.InterviewTurn {
	if len(parsed) < 4 {
		return parsed
	}
	// If scrollback + full-screen Ink redraw caused the same >=2-turn sequence
	// to appear twice inside parsed, keep from the latest copy onward.
	for split := len(parsed) - 2; split >= 2; split-- {
		for j := 0; j+1 < split; j++ {
			if turnsMatchForAlign(parsed[j], parsed[split]) &&
				turnsMatchForAlign(parsed[j+1], parsed[split+1]) &&
				(len(parsed[split].Text) >= 20 || len(parsed[split+1].Text) >= 20) {
				return parsed[split:]
			}
		}
	}
	return parsed
}

func isSameNoteTurn(existing, parsed models.InterviewTurn) bool {
	if existing.Speaker != "candidate" || parsed.Speaker != "candidate" {
		return false
	}
	if !strings.HasPrefix(existing.Text, "[Note] ") {
		return false
	}
	noteBody := strings.TrimPrefix(existing.Text, "[Note] ")
	return parsed.Text == noteBody || (parsed.Text != "" && strings.HasPrefix(noteBody, parsed.Text))
}

func turnsMatchForAlign(a, b models.InterviewTurn) bool {
	if a.Speaker != b.Speaker {
		return false
	}
	if a.Text == b.Text || isSameNoteTurn(a, b) {
		return true
	}
	if strings.HasPrefix(b.Text, a.Text) || strings.HasPrefix(a.Text, b.Text) {
		return true
	}
	if a.Speaker == "interviewer" && len(a.Text) >= 20 && len(b.Text) >= 20 && a.Text[:18] == b.Text[:18] {
		return true
	}
	return false
}

func turnsCompatible(a, b models.InterviewTurn) bool {
	if a.Speaker != b.Speaker {
		return false
	}
	return turnsMatchForAlign(a, b) || len(b.Text) >= len(a.Text)
}

func (p *transcriptParser) extractConversationLines(lines []string) []string {
	// 1. Start strictly AFTER the voice-chat start banner if still visible on screen,
	// so the echoed --prompt-interactive setup prompt and startup banner never leak.
	startIdx := 0
	for i, raw := range lines {
		low := strings.ToLower(cleanLineText(raw))
		if strings.Contains(low, "started voice chat") ||
			strings.Contains(low, "talk to the agent; typed prompts") ||
			strings.Contains(low, "on an empty prompt hangs up") ||
			strings.HasPrefix(low, "> /voice") {
			startIdx = i + 1
		}
	}

	// 2. Cut off bottom TUI input box / status bar / autocomplete menu.
	cutIdx := len(lines)
	for i := len(lines) - 1; i >= startIdx; i-- {
		trimmed := strings.TrimSpace(lines[i])
		if isRuleLine(trimmed) {
			hasFooter := false
			for j := i + 1; j < len(lines) && j <= i+8; j++ {
				low := strings.ToLower(strings.TrimSpace(lines[j]))
				if low == ">" || low == "❯" || strings.HasPrefix(low, "> auto mode:") ||
					strings.Contains(low, "? for shortcuts") || strings.Contains(low, "● live ") ||
					strings.Contains(low, "esc to cancel") || strings.HasPrefix(low, "> /") {
					hasFooter = true
					break
				}
			}
			if hasFooter {
				cutIdx = i
				if i >= startIdx+2 && isRuleLine(strings.TrimSpace(lines[i-2])) && isInputPromptLine(strings.TrimSpace(lines[i-1])) {
					cutIdx = i - 2
				}
				break
			}
		}
	}

	out := make([]string, 0, cutIdx-startIdx)
	appendBlankBoundary := func() {
		if len(out) > 0 && out[len(out)-1] != "" {
			out = append(out, "")
		}
	}
	for i := startIdx; i < cutIdx; i++ {
		if strings.TrimSpace(lines[i]) == "" {
			appendBlankBoundary()
			continue
		}
		line := cleanLineText(lines[i])
		if line == "" {
			appendBlankBoundary()
			continue
		}
		// Skip lines that were already on screen before voice_live started
		// (only relevant once the "started voice chat" anchor scrolls off the top).
		if startIdx == 0 && p.preVoiceLines[line] {
			appendBlankBoundary()
			continue
		}
		if isTUIChromeLine(line) {
			appendBlankBoundary()
			continue
		}
		if p.isAutoStartLine(line) {
			appendBlankBoundary()
			continue
		}
		out = append(out, line)
	}
	for len(out) > 0 && out[len(out)-1] == "" {
		out = out[:len(out)-1]
	}
	return out
}

func parseScreenTurns(lines []string, screenCols int) (turns []models.InterviewTurn, endRequested bool) {
	if screenCols <= 0 {
		screenCols = defaultPTYCols
	}
	inCandidate := false
	prevCandidateRawLen := 0

	for _, line := range lines {
		if strings.TrimSpace(line) == "" {
			inCandidate = false
			prevCandidateRawLen = 0
			continue
		}
		if strings.Contains(line, endInterviewMarker) {
			endRequested = true
			line = strings.TrimSpace(strings.ReplaceAll(line, endInterviewMarker, ""))
			if line == "" {
				inCandidate = false
				prevCandidateRawLen = 0
				continue
			}
		}

		trimmed := strings.TrimSpace(line)
		if m := leadingRuleRe.FindStringSubmatch(trimmed); len(m) == 2 {
			trimmed = strings.TrimSpace(m[1])
		}
		if trimmed == "" {
			inCandidate = false
			prevCandidateRawLen = 0
			continue
		}

		if strings.HasPrefix(trimmed, "> ") || strings.HasPrefix(trimmed, "❯ ") ||
			strings.HasPrefix(trimmed, "You:") || strings.HasPrefix(trimmed, "you:") {
			var body string
			if strings.HasPrefix(trimmed, "You:") || strings.HasPrefix(trimmed, "you:") {
				body = collapseSpaces(trimmed[4:])
			} else {
				body = collapseSpaces(strings.TrimPrefix(strings.TrimPrefix(trimmed, "> "), "❯ "))
			}
			if body == "" || strings.HasPrefix(body, "/") || strings.HasPrefix(strings.ToLower(body), "auto mode:") ||
				isSyntheticPromptText(body) {
				inCandidate = false
				prevCandidateRawLen = 0
				continue
			}
			turns = append(turns, models.InterviewTurn{Speaker: "candidate", Text: body})
			inCandidate = true
			prevCandidateRawLen = len([]rune(trimmed))
			continue
		}

		if strings.HasPrefix(trimmed, "Interviewer:") || strings.HasPrefix(trimmed, "interviewer:") {
			inCandidate = false
			prevCandidateRawLen = 0
			body := collapseSpaces(trimmed[12:])
			if body != "" {
				turns = append(turns, models.InterviewTurn{Speaker: "interviewer", Text: body})
			}
			continue
		}

		hasBulletMarker := strings.HasPrefix(trimmed, "●") || strings.HasPrefix(trimmed, "◆")
		cleaned := collapseSpaces(strings.TrimLeft(trimmed, "●◆• "))
		if cleaned == "" {
			inCandidate = false
			prevCandidateRawLen = 0
			continue
		}

		if inCandidate && len(turns) > 0 && turns[len(turns)-1].Speaker == "candidate" &&
			!hasBulletMarker && !isVoiceNarrationSentence(cleaned) &&
			isWrappedCandidateContinuation(prevCandidateRawLen, cleaned, screenCols) {
			turns[len(turns)-1].Text += " " + cleaned
			prevCandidateRawLen = len([]rune(trimmed))
			continue
		}

		inCandidate = false
		prevCandidateRawLen = 0

		if len(turns) > 0 && turns[len(turns)-1].Speaker == "interviewer" {
			turns[len(turns)-1].Text += " " + cleaned
		} else {
			turns = append(turns, models.InterviewTurn{Speaker: "interviewer", Text: cleaned})
		}
	}

	return turns, endRequested
}

// isWrappedCandidateContinuation detects Ink word-wrapped lines of a `> ` candidate
// speech block. Ink wraps before the right margin when adding the first word of the
// next line would overflow screenCols (with a small allowance for box padding).
func isWrappedCandidateContinuation(prevLineRunes int, nextLine string, screenCols int) bool {
	if prevLineRunes <= 0 || screenCols <= 20 {
		return false
	}
	firstWord := nextLine
	if sp := strings.IndexByte(nextLine, ' '); sp > 0 {
		firstWord = nextLine[:sp]
	}
	firstWordRunes := len([]rune(firstWord))
	return prevLineRunes+1+firstWordRunes >= screenCols-10
}

func (p *transcriptParser) snapshot() ([]models.InterviewTurn, string) {
	out := make([]models.InterviewTurn, len(p.committed))
	copy(out, p.committed)
	return out, strings.Join(p.rawLines, "\n")
}

func isRuleLine(s string) bool {
	if len(s) < 6 {
		return false
	}
	return strings.Trim(s, "─━═-_ ") == ""
}

func isInputPromptLine(s string) bool {
	low := strings.ToLower(strings.TrimSpace(s))
	return low == ">" || low == "❯" || strings.HasPrefix(low, "> auto mode:") || strings.HasPrefix(low, "> /")
}

func cleanLineText(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= 0x2800 && r <= 0x28FF {
			continue
		}
		if unicode.IsControl(r) && r != '\t' {
			continue
		}
		b.WriteRune(r)
	}
	return strings.TrimSpace(b.String())
}

func isTUIChromeLine(line string) bool {
	lower := strings.ToLower(line)
	if isRuleLine(line) {
		return true
	}
	if strings.Trim(line, ">❯●◆•·-─━┃┌┐└┘│▄▀█ ") == "" {
		return true
	}
	if strings.Contains(line, "▀▀▀▀") || strings.Contains(line, "▄▀▀") {
		return true
	}
	if slashMenuLineRe.MatchString(line) || moreItemsLineRe.MatchString(line) || resumeCmdLineRe.MatchString(line) || thinkingTimerRe.MatchString(line) {
		return true
	}
	if len(line) >= 75 && strings.HasSuffix(line, "...") && !strings.Contains(line, "?") {
		return true
	}
	for _, marker := range []string{
		"? for shortcuts",
		"esc to cancel",
		"esc to dismiss",
		"auto mode:",
		"auto is now the default",
		"press shift+tab",
		"tip: press shift+tab",
		"tip: press ctrl+b",
		"↑/↓ navigate",
		"enter select",
		"tab complete",
		"gemini 4 ",
		"google ai pro",
		"antigravity cli",
		"accessing workspace",
		"do you trust the contents",
		"yes, i trust this folder",
		"no, exit",
		"welcome to the antigravity",
		"currently not signed in",
		"signing in...",
		"select login method",
		"continue with google",
		"use enterprise sso",
		"● live ",
		"f6 mute",
		"f7 hang up",
		"started voice chat",
		"stopped voice chat",
		"talk to the agent; typed prompts still work",
		"on an empty prompt hangs up",
		"generating",
		"loading...",
		"evaluating...",
		"working...",
		"thinking...",
		"resume with -c",
		"browse and resume past conversations",
		"add a directory to the workspace",
		"list available custom agents",
		"view and review artifacts",
		"ask a side question without interrupting",
		"show release notes and changes",
		"elite code review expert",
		"use when implementing any feature or bugfix",
		"compress natural language memory files",
		"placement-mock-interview-",
		"you are conducting a strict",
		"strict context & file-access rules",
		"strict interviewer conduct",
		"direct voice execution rule",
		"voice mode handoff rule",
		"non-answer / refusal escalation",
		"--- setup context ---",
		"authorized exact file paths",
		"for this setup turn only, reply with",
		"[candidate resume]",
		"[candidate profile summary]",
		"[placement drive context]",
		"start the interview now and ask your first questio",
	} {
		if strings.Contains(lower, marker) {
			return true
		}
	}
	if lower == "ready" || lower == "y" || lower == "a" || lower == "g" || lower == "speaki" {
		return true
	}
	if strings.HasPrefix(lower, "/voi") || strings.HasPrefix(lower, "> /voice") ||
		strings.HasPrefix(lower, "/voice") || strings.HasPrefix(lower, "> /exit") ||
		strings.HasPrefix(lower, "⎿") || strings.HasPrefix(lower, "└") ||
		strings.HasPrefix(lower, "listening ·") {
		return true
	}
	return false
}

func (p *transcriptParser) isAutoStartLine(line string) bool {
	trimmed := strings.TrimSpace(line)
	if m := leadingRuleRe.FindStringSubmatch(trimmed); len(m) == 2 {
		trimmed = strings.TrimSpace(m[1])
	}
	if !strings.HasPrefix(trimmed, "> ") && !strings.HasPrefix(trimmed, "❯ ") &&
		!strings.HasPrefix(trimmed, "You:") && !strings.HasPrefix(trimmed, "you:") {
		return false
	}
	var body string
	if strings.HasPrefix(trimmed, "You:") || strings.HasPrefix(trimmed, "you:") {
		body = collapseSpaces(trimmed[4:])
	} else {
		body = collapseSpaces(strings.TrimPrefix(strings.TrimPrefix(trimmed, "> "), "❯ "))
	}
	low := strings.ToLower(strings.TrimSpace(body))
	if low == "" {
		return false
	}
	if isSyntheticPromptText(low) {
		return true
	}
	if p.expectingAutoStart && len(p.dialog) == 0 && strings.HasPrefix(strings.ToLower(autoStartSignal), low) {
		return true
	}
	return false
}

func isSyntheticPromptText(body string) bool {
	low := strings.ToLower(strings.TrimSpace(body))
	return low == strings.ToLower(autoStartSignal) ||
		strings.HasPrefix(low, "hello, i am ready") ||
		strings.HasPrefix(low, "follow gemini.md strictly") ||
		low == "please start the interview." ||
		strings.HasPrefix(low, "hello, let's begi") ||
		strings.HasPrefix(low, "start the interview now and ask your first questio")
}

func collapseSpaces(s string) string {
	fields := strings.Fields(s)
	if len(fields) == 0 {
		return ""
	}
	return strings.Join(fields, " ")
}

var contractionReplacements = map[string]string{
	"we'll":     "we will",
	"we're":     "we are",
	"we've":     "we have",
	"i'm":       "i am",
	"i'll":      "i will",
	"i've":      "i have",
	"i'd":       "i would",
	"you're":    "you are",
	"you'll":    "you will",
	"you've":    "you have",
	"you'd":     "you would",
	"they're":   "they are",
	"they'll":   "they will",
	"let's":     "let us",
	"that's":    "that is",
	"there's":   "there is",
	"what's":    "what is",
	"it's":      "it is",
	"isn't":     "is not",
	"aren't":    "are not",
	"wasn't":    "was not",
	"weren't":   "were not",
	"don't":     "do not",
	"doesn't":   "does not",
	"didn't":    "did not",
	"can't":     "cannot",
	"couldn't":  "could not",
	"wouldn't":  "would not",
	"shouldn't": "should not",
	"haven't":   "have not",
	"hasn't":    "has not",
	"won't":     "will not",
}

// dedupInterviewerText strips spoken TTS repetitions emitted by agy's voice layer
// directly after the main agent's response while preserving unique sentences.
func dedupInterviewerText(text string) (string, bool) {
	sentences := splitSentences(text)
	if len(sentences) <= 1 {
		if len(sentences) == 1 && isVoiceNarrationSentence(sentences[0]) {
			return "", false
		}
		return text, false
	}

	var kept []string
	var keptWords []string
	var keptSentencesWords [][]string
	echoMode := false
	sawQuestion := false
	superseded := false

	for idx, sent := range sentences {
		if isVoiceNarrationSentence(sent) {
			continue
		}
		normWords := normalizeDedupWords(sent)
		isFinal := idx == len(sentences)-1 && !endsSentence(sent)

		if len(normWords) == 0 {
			continue
		}

		// Check duplicate BEFORE fresh-welcome supersession so an identical TTS greeting
		// does not wipe out the cleaner original opening + question.
		isDup := false
		if isFinal {
			if len(normWords) >= 5 && containsWindowOverlap(keptWords, normWords, 0.85) {
				isDup = true
			} else if isCompactTextDuplicate(strings.Join(kept, " "), sent, 0.70) {
				isDup = true
			} else if echoMode && len(normWords) >= 3 && hasSubsequencePrefix(keptWords, normWords) {
				isDup = true
			} else if len(normWords) >= 3 && matchesPriorSentenceOpener(keptSentencesWords, normWords) {
				isDup = true
			}
		} else {
			threshold := 5
			if echoMode {
				threshold = 4
			}
			if (len(normWords) >= threshold && containsWindowOverlap(keptWords, normWords, 0.80)) ||
				isCompactTextDuplicate(strings.Join(kept, " "), sent, 0.65) {
				isDup = true
				echoMode = true
			}
		}

		if isDup {
			continue
		}

		// If Voice Live spoke a preliminary question before the main agent's formal
		// interview welcome ("Hello <name>, welcome to your ... interview"), supersede
		// the preliminary filler so only one cohesive opening remains.
		if sawQuestion && isFreshInterviewWelcome(sent) {
			kept = nil
			keptWords = nil
			keptSentencesWords = nil
			echoMode = false
			sawQuestion = false
			superseded = true
		}
		echoMode = false
		if strings.Contains(sent, "?") {
			sawQuestion = true
		}
		kept = append(kept, sent)
		keptWords = append(keptWords, normWords...)
		keptSentencesWords = append(keptSentencesWords, normWords)
	}

	// Bidirectional fragmented-echo prune: if a clipped earlier fragment (e.g.
	// from scrolled output) is >=75% covered by subsequent complete sentences,
	// drop the fragmented copy so only the complete sentence remains.
	if len(kept) >= 2 {
		kept = pruneCoveredFragments(kept, keptSentencesWords)
	}

	if len(kept) == 0 {
		return "", superseded
	}
	return strings.Join(kept, " "), superseded
}

func isVoiceNarrationSentence(sent string) bool {
	trimmed := strings.TrimSpace(sent)
	if trimmed == "" || strings.Contains(trimmed, "?") {
		return false
	}
	return voiceNarrationRe.MatchString(trimmed) || voiceAssistantMetaRe.MatchString(trimmed)
}

func pruneCoveredFragments(kept []string, sentWords [][]string) []string {
	drop := make([]bool, len(kept))
	for i := 0; i < len(kept)-1; i++ {
		pw := sentWords[i]
		if len(pw) < 6 {
			continue
		}
		var laterWords []string
		for j := i + 1; j < len(kept); j++ {
			laterWords = append(laterWords, sentWords[j]...)
		}
		if len(laterWords) > len(pw) && containsWindowOverlap(laterWords, pw, 0.75) {
			drop[i] = true
		}
	}
	out := make([]string, 0, len(kept))
	for i := range kept {
		if !drop[i] {
			out = append(out, kept[i])
		}
	}
	return out
}

func endsSentence(s string) bool {
	s = strings.TrimSpace(s)
	return strings.HasSuffix(s, ".") || strings.HasSuffix(s, "?") || strings.HasSuffix(s, "!")
}

func splitSentences(text string) []string {
	var out []string
	var cur strings.Builder
	runes := []rune(strings.TrimSpace(text))
	for i := 0; i < len(runes); i++ {
		r := runes[i]
		cur.WriteRune(r)
		if (r == '.' || r == '?' || r == '!') && i+1 < len(runes) && unicode.IsSpace(runes[i+1]) {
			if seg := strings.TrimSpace(cur.String()); seg != "" {
				out = append(out, seg)
			}
			cur.Reset()
		}
	}
	if seg := strings.TrimSpace(cur.String()); seg != "" {
		out = append(out, seg)
	}
	return out
}

func normalizeDedupWords(s string) []string {
	var out []string
	for _, tok := range strings.Fields(strings.ToLower(s)) {
		tok = strings.ReplaceAll(tok, "’", "'")
		tok = strings.Trim(tok, ".,!?;:\"'()[]{}")
		if tok == "" {
			continue
		}
		if repl, ok := contractionReplacements[tok]; ok {
			out = append(out, strings.Fields(repl)...)
			continue
		}
		// Split compound punctuation like sync.RWMutex or expiry—how
		cleaned := strings.FieldsFunc(tok, func(r rune) bool {
			return !unicode.IsLetter(r) && !unicode.IsDigit(r)
		})
		out = append(out, cleaned...)
	}
	return out
}

func containsWindowOverlap(haystack, needle []string, minRatio float64) bool {
	if len(needle) == 0 || len(haystack) < len(needle) {
		return false
	}
	winLen := len(needle) + 3
	if winLen > len(haystack) {
		winLen = len(haystack)
	}
	maxStart := len(haystack) - len(needle)
	for start := 0; start <= maxStart; start++ {
		end := start + winLen
		if end > len(haystack) {
			end = len(haystack)
		}
		matched := orderedMatchCount(haystack[start:end], needle)
		if float64(matched)/float64(len(needle)) >= minRatio {
			return true
		}
	}
	return false
}

func hasSubsequencePrefix(haystack, needle []string) bool {
	if len(needle) == 0 || len(haystack) < len(needle) {
		return false
	}
	for start := 0; start <= len(haystack)-len(needle); start++ {
		if orderedMatchCount(haystack[start:start+len(needle)], needle) == len(needle) {
			return true
		}
	}
	return false
}

func matchesPriorSentenceOpener(kept [][]string, needle []string) bool {
	if len(needle) < 3 {
		return false
	}
	for _, kw := range kept {
		if len(kw) < len(needle) {
			continue
		}
		match := true
		for i := range needle {
			if kw[i] != needle[i] {
				match = false
				break
			}
		}
		if match {
			return true
		}
	}
	return false
}

func isFreshInterviewWelcome(sent string) bool {
	low := strings.ToLower(strings.TrimSpace(sent))
	if strings.Contains(low, "thanks for joining") || strings.Contains(low, "thank you for joining") {
		return true
	}
	if strings.Contains(low, "welcome to your ") || strings.Contains(low, "welcome to the ") {
		return containsAny(low, "interview", "technical", "behavioral", "mock")
	}
	return strings.Contains(low, "welcome, ") && containsAny(low, "interview", "technical", "behavioral", "mock")
}

// isCompactTextDuplicate detects TTS echoes where streaming chunks dropped
// spaces between words (e.g., "builta", "Goachieving", "concurrentreads") by
// comparing lowercase alphanumeric 8-character shingles.
func isCompactTextDuplicate(haystackText, needleText string, minRatio float64) bool {
	hay := compactAlphaNum(haystackText)
	ndl := compactAlphaNum(needleText)
	const shingleLen = 8
	if len(ndl) < 24 || len(hay) < shingleLen {
		return false
	}
	total, matched := 0, 0
	for i := 0; i <= len(ndl)-shingleLen; i += 2 {
		total++
		if strings.Contains(hay, ndl[i:i+shingleLen]) {
			matched++
		}
	}
	return total > 0 && float64(matched)/float64(total) >= minRatio
}

func compactAlphaNum(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func orderedMatchCount(window, needle []string) int {
	wi, matched := 0, 0
	for _, nw := range needle {
		for j := wi; j < len(window); j++ {
			if window[j] == nw {
				matched++
				wi = j + 1
				break
			}
		}
	}
	return matched
}
