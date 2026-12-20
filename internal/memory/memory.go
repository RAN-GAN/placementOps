package memory

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

const defaultLearnedBlockMaxChars = 6000

// BuildLearnedMemoryPromptBlock formats persisted candidate memories into a dense,
// token-budgeted section for interview and practice system prompts.
func BuildLearnedMemoryPromptBlock(memories []models.CandidateMemory, focus string, maxChars int) string {
	if len(memories) == 0 {
		return ""
	}
	if maxChars <= 0 {
		maxChars = defaultLearnedBlockMaxChars
	}

	active := make([]models.CandidateMemory, 0, len(memories))
	for _, m := range memories {
		if m.Archived {
			continue
		}
		if strings.TrimSpace(m.Subject) == "" && strings.TrimSpace(m.Summary) == "" {
			continue
		}
		active = append(active, m)
	}
	if len(active) == 0 {
		return ""
	}

	lowFocus := strings.ToLower(strings.TrimSpace(focus))
	scoreMemory := func(m models.CandidateMemory) int {
		score := 0
		if m.Pinned {
			score += 100
		}
		switch m.Category {
		case models.MemoryProject:
			score += 40
			if strings.Contains(lowFocus, "project") || strings.Contains(lowFocus, "resume") ||
				strings.Contains(lowFocus, "system") || strings.Contains(lowFocus, "technical") ||
				strings.Contains(lowFocus, "clarity") {
				score += 25
			}
		case models.MemoryWeaknessGap:
			score += 35
		case models.MemoryExperience, models.MemoryStory:
			score += 30
			if strings.Contains(lowFocus, "hr") || strings.Contains(lowFocus, "behavioral") ||
				strings.Contains(lowFocus, "etiquette") || strings.Contains(lowFocus, "leadership") ||
				strings.Contains(lowFocus, "teamwork") {
				score += 25
			}
		case models.MemoryTechnicalClaim:
			score += 25
		default:
			score += 15
		}
		if len(m.FollowUps) > 0 {
			score += 15
		}
		if len(m.WeakSpots) > 0 {
			score += 10
		}
		return score
	}

	sort.SliceStable(active, func(i, j int) bool {
		si, sj := scoreMemory(active[i]), scoreMemory(active[j])
		if si != sj {
			return si > sj
		}
		ti := memoryRecency(active[i])
		tj := memoryRecency(active[j])
		return ti.After(tj)
	})

	var b strings.Builder
	b.WriteString("[Candidate Learned Memory — Facts & Gaps From Previous Sessions]\n")
	b.WriteString("Use these facts as already-known context. Do NOT re-ask shallow intro questions already answered here; instead anchor to these specifics and drill deeper into unexplored trade-offs, failure modes, and open follow-up angles.\n")

	for _, m := range active {
		entry := formatSingleMemoryEntry(m)
		if b.Len()+len(entry) > maxChars {
			if b.Len() < maxChars-120 {
				remain := maxChars - b.Len() - 24
				if remain > 80 {
					b.WriteString(entry[:remain])
					b.WriteString("\n... [truncated]\n")
				}
			}
			break
		}
		b.WriteString(entry)
	}

	return strings.TrimSpace(b.String())
}

func memoryRecency(m models.CandidateMemory) time.Time {
	if m.LastDiscussedAt != nil && !m.LastDiscussedAt.IsZero() {
		return *m.LastDiscussedAt
	}
	if !m.UpdatedAt.IsZero() {
		return m.UpdatedAt
	}
	return m.CreatedAt
}

func formatSingleMemoryEntry(m models.CandidateMemory) string {
	var b strings.Builder
	pinTag := ""
	if m.Pinned {
		pinTag = "[PINNED] "
	}
	catTag := strings.ToUpper(strings.ReplaceAll(string(m.Category), "_", " "))
	fmt.Fprintf(&b, "\n- %s[%s] %s", pinTag, catTag, strings.TrimSpace(m.Subject))
	if sum := strings.TrimSpace(m.Summary); sum != "" && !strings.EqualFold(sum, strings.TrimSpace(m.Subject)) {
		fmt.Fprintf(&b, ": %s", sum)
	}
	b.WriteByte('\n')

	if len(m.Details.TechStack) > 0 {
		fmt.Fprintf(&b, "  Stack: %s\n", strings.Join(m.Details.TechStack, ", "))
	}
	if arch := strings.TrimSpace(m.Details.Architecture); arch != "" {
		fmt.Fprintf(&b, "  Architecture: %s\n", arch)
	}
	if own := strings.TrimSpace(m.Details.UserOwnership); own != "" {
		fmt.Fprintf(&b, "  Personal Ownership: %s\n", own)
	}
	if len(m.Details.Metrics) > 0 {
		fmt.Fprintf(&b, "  Metrics/Scale: %s\n", strings.Join(m.Details.Metrics, "; "))
	}
	if len(m.Details.TradeOffs) > 0 {
		fmt.Fprintf(&b, "  Trade-offs Discussed: %s\n", strings.Join(m.Details.TradeOffs, "; "))
	}
	if len(m.Details.BugsOrChallenges) > 0 {
		fmt.Fprintf(&b, "  Bugs/Challenges: %s\n", strings.Join(m.Details.BugsOrChallenges, "; "))
	}
	if len(m.WeakSpots) > 0 {
		fmt.Fprintf(&b, "  Weak Spots to Probe: %s\n", strings.Join(m.WeakSpots, "; "))
	}
	if len(m.FollowUps) > 0 {
		fmt.Fprintf(&b, "  Open Deep-Dive Questions: %s\n", strings.Join(m.FollowUps, " | "))
	}
	return b.String()
}

// BuildLiveWorkingMemoryMarkdown produces the live `authorized/session_memory.md` file
// written into a live voice session workspace so agy always has an exact ledger on disk.
func BuildLiveWorkingMemoryMarkdown(learned []models.CandidateMemory, pinnedInSession []string, turns []models.InterviewTurn) string {
	var b strings.Builder
	b.WriteString("# Live Session Working Memory Ledger\n")
	b.WriteString("Automatically maintained during this interview. Use this to avoid forgetting details the candidate shared earlier in this session or in prior sessions.\n\n")

	if len(pinnedInSession) > 0 {
		b.WriteString("## Pinned Facts From This Session\n")
		for _, p := range pinnedInSession {
			if tr := strings.TrimSpace(p); tr != "" {
				fmt.Fprintf(&b, "- %s\n", tr)
			}
		}
		b.WriteByte('\n')
	}

	substantive := extractSubstantiveCandidateStatements(turns)
	if len(substantive) > 0 {
		b.WriteString("## Candidate Statements Captured In This Session\n")
		for _, item := range substantive {
			fmt.Fprintf(&b, "- %s\n", item)
		}
		b.WriteByte('\n')
	}

	if block := BuildLearnedMemoryPromptBlock(learned, "", 4500); block != "" {
		b.WriteString("## Prior Session Memory\n")
		b.WriteString(block)
		b.WriteByte('\n')
	}
	return b.String()
}

// BuildSessionTurnRecap builds a compact working-memory recap for multi-turn text interviews
// so warm-worker restarts or long sessions retain prior project claims and pinned notes.
func BuildSessionTurnRecap(turns []models.InterviewTurn, pinnedInSession []string, maxChars int) string {
	if maxChars <= 0 {
		maxChars = 2400
	}
	substantive := extractSubstantiveCandidateStatements(turns)
	if len(substantive) == 0 && len(pinnedInSession) == 0 {
		return ""
	}
	return formatWorkingMemoryRecap(pinnedInSession, substantive, maxChars)
}

// BuildPracticeTurnRecap builds a compact working-memory recap for recorded-audio and text practice turns.
func BuildPracticeTurnRecap(turns []models.PracticeTurn, pinnedInSession []string, maxChars int) string {
	if maxChars <= 0 {
		maxChars = 2400
	}
	var statements []string
	for _, t := range turns {
		if t.Speaker != "candidate" {
			continue
		}
		if cleaned := cleanCandidateStatement(t.Text); cleaned != "" {
			statements = append(statements, cleaned)
		}
	}
	if len(statements) == 0 && len(pinnedInSession) == 0 {
		return ""
	}
	return formatWorkingMemoryRecap(pinnedInSession, keepAnchoredStatements(statements, 14), maxChars)
}

func formatWorkingMemoryRecap(pinned []string, statements []string, maxChars int) string {
	var b strings.Builder
	b.WriteString("[Session Working Memory — Facts Candidate Stated Earlier]\n")
	if len(pinned) > 0 {
		b.WriteString("Pinned Highlights:\n")
		for _, p := range pinned {
			if tr := strings.TrimSpace(p); tr != "" {
				fmt.Fprintf(&b, "- %s\n", tr)
			}
		}
	}
	if len(statements) > 0 {
		b.WriteString("Earlier Candidate Claims (anchor follow-ups here instead of skimming or re-asking basics):\n")
		for _, s := range statements {
			line := fmt.Sprintf("- %s\n", s)
			if b.Len()+len(line) > maxChars {
				break
			}
			b.WriteString(line)
		}
	}
	return strings.TrimSpace(b.String())
}

func extractSubstantiveCandidateStatements(turns []models.InterviewTurn) []string {
	var raw []string
	for _, t := range turns {
		if t.Speaker != "candidate" {
			continue
		}
		if cleaned := cleanCandidateStatement(t.Text); cleaned != "" {
			raw = append(raw, cleaned)
		}
	}
	return keepAnchoredStatements(raw, 18)
}

func keepAnchoredStatements(items []string, maxItems int) []string {
	if len(items) <= maxItems {
		return items
	}
	// Preserve early detailed project/story explanations (>100 chars) + most recent turns.
	var anchored []string
	earlyBudget := maxItems / 3
	recentStart := len(items) - (maxItems - earlyBudget)
	for i := 0; i < recentStart && len(anchored) < earlyBudget; i++ {
		if len(items[i]) >= 100 {
			anchored = append(anchored, items[i])
		}
	}
	for i := recentStart; i < len(items); i++ {
		anchored = append(anchored, items[i])
	}
	return anchored
}

func cleanCandidateStatement(text string) string {
	cleaned := strings.TrimSpace(text)
	cleaned = strings.TrimPrefix(cleaned, "[Note] ")
	cleaned = strings.TrimSpace(cleaned)
	if cleaned == "" {
		return ""
	}
	low := strings.ToLower(strings.Trim(cleaned, ".!?, "))
	switch low {
	case "hello", "hi", "hey", "hello, i am ready", "i am ready", "ready", "yes", "no", "ok", "okay", "sure", "thanks", "thank you", "skip", "pass", "i don't know", "idk":
		return ""
	}
	if len(strings.Fields(cleaned)) < 4 && len(cleaned) < 24 {
		return ""
	}
	if len(cleaned) > 420 {
		cleaned = strings.TrimSpace(cleaned[:420]) + "…"
	}
	return cleaned
}
