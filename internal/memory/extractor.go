package memory

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

var jsonFenceRe = regexp.MustCompile("(?s)```(?:json)?\\s*(\\{.*?\\})\\s*```")

type extractedMemoryDTO struct {
	MatchedExistingID string               `json:"matched_existing_id"`
	Category          string               `json:"category"`
	Subject           string               `json:"subject"`
	Summary           string               `json:"summary"`
	Details           models.MemoryDetails `json:"details"`
	FollowUps         []string             `json:"follow_ups"`
	WeakSpots         []string             `json:"weak_spots"`
}

type extractionPayloadDTO struct {
	Memories []extractedMemoryDTO `json:"memories"`
}

// BuildExtractionPrompt constructs the system preamble and prompt to extract
// structured candidate memories (projects, experience, stories, weak spots, follow-ups)
// from a completed interview or practice transcript.
func BuildExtractionPrompt(
	sourceType string,
	company string,
	role string,
	focus string,
	transcriptText string,
	existing []models.CandidateMemory,
) (string, string) {
	sys := `You are a strict, factual Candidate Memory Extractor for PlacementOps.

RULES:
1. Extract ONLY concrete facts, projects, experiences, stories, technical decisions, metrics, bugs, and gaps that the CANDIDATE explicitly stated or demonstrated in the transcript below.
2. NEVER invent technologies, numbers, companies, or claims the candidate did not say.
3. NEVER invoke any tools, files, or shell commands. Return ONLY valid JSON.
4. Consolidate: if the candidate discussed a project/topic already listed under [Existing Candidate Memories], set "matched_existing_id" to that memory's ID and use the same "subject" so new details merge cleanly instead of creating duplicates.
5. For each project or experience discussed, generate 1-3 sharp, deep "follow_ups" (questions the interviewer did NOT get to yet or should drill deeper into next time—architecture trade-offs, failure modes, personal ownership, metrics) and concrete "weak_spots" (where the candidate was vague, hand-wavy, or lacked metrics).
6. Skip trivial greetings or empty turns. Return {"memories": []} if nothing substantive was shared.

Output ONLY one fenced json block matching this exact schema:
` + "```json\n" + `{
  "memories": [
    {
      "matched_existing_id": "",
      "category": "project|experience|story|technical_claim|weakness_gap|fact",
      "subject": "Short canonical title (e.g. Distributed Rate Limiter)",
      "summary": "2-3 dense factual sentences summarizing what the candidate explained",
      "details": {
        "tech_stack": ["Go", "Redis"],
        "architecture": "How components interact as described by candidate",
        "user_ownership": "What the candidate personally built or owned",
        "metrics": ["10k RPS", "p99 4ms"],
        "trade_offs": ["Chose eventual consistency for availability"],
        "bugs_or_challenges": ["Hot-key contention fixed via sharding"]
      },
      "weak_spots": ["Did not explain Redis failover behavior"],
      "follow_ups": ["How do you reconcile token drift across sharded keys during failover?"]
    }
  ]
}` + "\n```"

	var p strings.Builder
	fmt.Fprintf(&p, "Source Type: %s\n", strings.TrimSpace(sourceType))
	if strings.TrimSpace(company) != "" || strings.TrimSpace(role) != "" {
		fmt.Fprintf(&p, "Context: %s — %s\n", strings.TrimSpace(company), strings.TrimSpace(role))
	}
	if strings.TrimSpace(focus) != "" {
		fmt.Fprintf(&p, "Focus: %s\n", strings.TrimSpace(focus))
	}

	if len(existing) > 0 {
		p.WriteString("\n[Existing Candidate Memories — Reuse matched_existing_id when updating same subject]\n")
		maxExisting := 25
		if len(existing) < maxExisting {
			maxExisting = len(existing)
		}
		for i := 0; i < maxExisting; i++ {
			m := existing[i]
			if m.Archived {
				continue
			}
			fmt.Fprintf(&p, "- id=%q | category=%s | subject=%q | summary=%s\n",
				m.ID, m.Category, m.Subject, truncateRunes(m.Summary, 180))
		}
	}

	p.WriteString("\n[Transcript]\n")
	p.WriteString(truncateRunes(strings.TrimSpace(transcriptText), 16000))
	p.WriteByte('\n')

	return sys, p.String()
}

// ParseExtractionResponse parses the JSON response from the memory extractor into CandidateMemory structs.
func ParseExtractionResponse(raw, sourceType, sourceID string) ([]models.CandidateMemory, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return nil, fmt.Errorf("empty extraction output")
	}

	candidate := cleaned
	if m := jsonFenceRe.FindStringSubmatch(cleaned); len(m) == 2 {
		candidate = strings.TrimSpace(m[1])
	} else if idx := strings.Index(cleaned, "{"); idx >= 0 {
		if block := extractBalancedJSONObject(cleaned[idx:]); block != "" {
			candidate = block
		}
	}

	var payload extractionPayloadDTO
	if err := json.Unmarshal([]byte(candidate), &payload); err != nil {
		return nil, fmt.Errorf("invalid extraction json: %w", err)
	}

	now := time.Now().UTC()
	out := make([]models.CandidateMemory, 0, len(payload.Memories))
	for _, item := range payload.Memories {
		subj := strings.TrimSpace(item.Subject)
		sum := strings.TrimSpace(item.Summary)
		if subj == "" && sum == "" {
			continue
		}
		cat := models.MemoryCategory(strings.ToLower(strings.TrimSpace(item.Category)))
		switch cat {
		case models.MemoryProject, models.MemoryExperience, models.MemoryStory,
			models.MemoryTechnicalClaim, models.MemoryWeaknessGap, models.MemoryFact:
		default:
			cat = models.MemoryProject
		}
		out = append(out, models.CandidateMemory{
			ID:              strings.TrimSpace(item.MatchedExistingID),
			Category:        cat,
			Subject:         subj,
			Summary:         sum,
			Details:         item.Details,
			FollowUps:       item.FollowUps,
			WeakSpots:       item.WeakSpots,
			SourceType:      sourceType,
			SourceID:        sourceID,
			LastDiscussedAt: &now,
		})
	}
	return out, nil
}

func extractBalancedJSONObject(s string) string {
	depth := 0
	inString := false
	escaped := false
	start := -1
	for i := 0; i < len(s); i++ {
		c := s[i]
		if escaped {
			escaped = false
			continue
		}
		if c == '\\' && inString {
			escaped = true
			continue
		}
		if c == '"' {
			inString = !inString
			continue
		}
		if inString {
			continue
		}
		if c == '{' {
			if depth == 0 {
				start = i
			}
			depth++
		} else if c == '}' {
			depth--
			if depth == 0 && start >= 0 {
				return s[start : i+1]
			}
		}
	}
	return ""
}

func truncateRunes(s string, max int) string {
	if max <= 0 || len(s) <= max {
		return s
	}
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "…"
}
