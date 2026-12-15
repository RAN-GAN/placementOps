package practice

import (
	"encoding/json"
	"regexp"
	"strings"

	"placement-tracker/internal/models"
)

var fillerPatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)\b(um+|uh+|er+|ah+)\b`),
	regexp.MustCompile(`(?i)\b(you know|sort of|kind of|i mean)\b`),
	regexp.MustCompile(`(?i)\b(basically|literally|actually)\b`),
}

// ComputeTranscriptMetrics calculates word count, turn average, and filler-word counts
// across candidate turns.
func ComputeTranscriptMetrics(turns []models.PracticeTurn) *models.TranscriptMetrics {
	m := &models.TranscriptMetrics{}
	seenFillers := map[string]struct{}{}

	for _, t := range turns {
		if t.Speaker != "candidate" {
			continue
		}
		text := strings.TrimPrefix(t.Text, "[Note] ")
		fields := strings.Fields(text)
		if len(fields) == 0 {
			continue
		}
		m.CandidateTurns++
		m.TotalWords += len(fields)

		for _, pat := range fillerPatterns {
			matches := pat.FindAllString(text, -1)
			m.FillerCount += len(matches)
			for _, match := range matches {
				low := strings.ToLower(strings.TrimSpace(match))
				if low != "" {
					seenFillers[low] = struct{}{}
				}
			}
		}
	}

	if m.CandidateTurns > 0 {
		m.AvgWordsTurn = m.TotalWords / m.CandidateTurns
	}
	for f := range seenFillers {
		m.FillersFound = append(m.FillersFound, f)
	}
	return m
}

// ParseEvaluationResponse extracts the structured JSON scorecard and markdown feedback
// returned by the evaluation agent.
func ParseEvaluationResponse(raw string) (score int, subscores []models.PracticeSubscore, verdict string, improvedDraft string, markdown string) {
	verdict = "Completed"
	cleaned := strings.TrimSpace(raw)
	subscores = []models.PracticeSubscore{}

	start := strings.Index(cleaned, "{")
	if start >= 0 {
		if jsonBlock := extractBalancedJSONObject(cleaned[start:]); jsonBlock != "" {
			var parsed struct {
				OverallScore  int                       `json:"overall_score"`
				Verdict       string                    `json:"verdict"`
				Subscores     []models.PracticeSubscore `json:"subscores"`
				ImprovedDraft string                    `json:"improved_draft"`
			}
			if json.Unmarshal([]byte(jsonBlock), &parsed) == nil {
				if parsed.OverallScore >= 0 && parsed.OverallScore <= 100 {
					score = parsed.OverallScore
				}
				if strings.TrimSpace(parsed.Verdict) != "" {
					verdict = strings.TrimSpace(parsed.Verdict)
				}
				for _, sub := range parsed.Subscores {
					if strings.TrimSpace(sub.Criterion) == "" {
						continue
					}
					if sub.Score < 0 {
						sub.Score = 0
					}
					if sub.Score > 100 {
						sub.Score = 100
					}
					subscores = append(subscores, sub)
				}
				improvedDraft = strings.TrimSpace(parsed.ImprovedDraft)

				// Strip leading ```json ... ``` fence when present.
				if idx := strings.Index(cleaned, "```"); idx >= 0 && idx < 40 {
					if end := strings.Index(cleaned[idx+3:], "```"); end >= 0 {
						cleaned = strings.TrimSpace(cleaned[:idx] + cleaned[idx+3+end+3:])
					}
				}
			}
		}
	}

	return score, subscores, verdict, improvedDraft, cleaned
}

func extractBalancedJSONObject(s string) string {
	depth := 0
	inStr := false
	escaped := false
	for i, r := range s {
		if inStr {
			if escaped {
				escaped = false
				continue
			}
			if r == '\\' {
				escaped = true
				continue
			}
			if r == '"' {
				inStr = false
			}
			continue
		}
		switch r {
		case '"':
			inStr = true
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return s[:i+1]
			}
		}
	}
	return ""
}
