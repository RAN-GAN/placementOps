package codinglab

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"placement-tracker/internal/models"
	"placement-tracker/internal/practice"
)

const (
	maxEvalPatchChars      = 16000
	maxEvalTranscriptChars = 12000
)

// CodingEvaluation stores an AI-generated post-session review and scorecard.
type CodingEvaluation struct {
	Status    string                    `json:"status"` // pending | generating | ready | error
	Score     int                       `json:"score"`
	Verdict   string                    `json:"verdict"`
	Subscores []models.PracticeSubscore `json:"subscores"`
	Markdown  string                    `json:"markdown"`
	Error     string                    `json:"error,omitempty"`
	UpdatedAt time.Time                 `json:"updated_at"`
}

// EvaluationPreamble enforces honest, strict, tool-free review output matching practice.ParseEvaluationResponse.
const EvaluationPreamble = `You are a strict, fair senior engineer evaluating a completed Coding Lab debugging session.

STRICT RULES:
1. Evaluate ONLY based on the actual session facts, test run history, code diff, and Pops AI transcript provided below. Do NOT invent code changes, test results, or events that are not shown.
2. NEVER invoke any tools, read files, or run commands. Respond directly in a single turn.
3. Calibrate scores honestly:
   - 0-35: incomplete, no meaningful fix, tests mostly failing, or abandoned immediately
   - 36-55: partial progress or heavy reliance on hints with notable gaps
   - 56-75: solid fix with minor code quality, process, or independence gaps
   - 76-90: strong, clean, minimal fix and disciplined debugging
   - 91-100: exceptional independent debugging, minimal clean diff, zero regressions
4. Output ONE fenced JSON block at the top matching this exact schema:
` + "```json\n" + `{"overall_score": 0, "verdict": "Strong Solve|Solid Solve|Partial Fix|Needs Practice|Incomplete", "subscores": [{"criterion": "Correctness", "score": 0, "note": "..."}, {"criterion": "Code Quality & Minimal Diff", "score": 0, "note": "..."}, {"criterion": "Debugging Process", "score": 0, "note": "..."}, {"criterion": "AI Hint Independence", "score": 0, "note": "..."}]}` + "\n```" + `
   Score ALL 4 criteria honestly (0-100) and cite a concrete detail from the test runs, patch, or transcript in each note.
5. Follow with concise, actionable markdown sections:
- ### Overall Assessment
- ### What Went Well
- ### Issues & Improvements
- ### Code Diff Review
- ### How You Used Pops
- ### Next Steps`

// BuildEvaluationPrompt assembles a bounded evaluation prompt containing challenge metadata,
// test attempt progression, final diff, and the full Pops AI transcript.
func BuildEvaluationPrompt(sess *Session, attempts []*TestAttempt, patch string, untracked []string, transcript []AssistantMessage) string {
	var b strings.Builder

	fmt.Fprintf(&b, "Challenge: %s (%s@%s)\n", sess.ChallengeTitle, sess.ChallengeID, sess.ChallengeVersion)
	fmt.Fprintf(&b, "Language: %s | Difficulty: %s | State: %s | Time Limit: %dm\n",
		sess.Language, sess.Difficulty, sess.State, sess.DurationMinutes)
	if sess.StartedAt != nil {
		end := sess.UpdatedAt
		if sess.SubmittedAt != nil {
			end = *sess.SubmittedAt
		}
		used := end.Sub(*sess.StartedAt)
		if used < 0 {
			used = 0
		}
		fmt.Fprintf(&b, "Time Used: %s\n", formatDuration(used))
	}
	if strings.TrimSpace(sess.Brief) != "" {
		fmt.Fprintf(&b, "\nChallenge Brief:\n%s\n", truncateText(sess.Brief, 2500))
	}

	b.WriteString("\nTest Attempt History:\n")
	if len(attempts) == 0 {
		b.WriteString("- No test runs recorded.\n")
	} else {
		for _, a := range attempts {
			regs := ""
			if len(a.Regressions) > 0 {
				regs = fmt.Sprintf(" | regressions=%s", strings.Join(a.Regressions, "; "))
			}
			extra := ""
			if a.Error != "" {
				extra = fmt.Sprintf(" | error=%s", a.Error)
			} else if a.Result != nil && a.Result.FailedSuites > 0 {
				extra = fmt.Sprintf(" | failed_suites=%d", a.Result.FailedSuites)
			}
			fmt.Fprintf(&b, "- #%d: %d passed, %d failed, %d skipped / %d total (%dms)%s%s\n",
				a.Attempt, a.Passed, a.Failed, a.Skipped, a.Total, a.DurationMS, regs, extra)
		}
	}

	if len(untracked) > 0 {
		fmt.Fprintf(&b, "\nUntracked/New Files: %s\n", strings.Join(untracked, ", "))
	}

	b.WriteString("\nFinal Patch (git diff vs baseline):\n")
	if strings.TrimSpace(patch) == "" {
		b.WriteString("(no code diff recorded)\n")
	} else {
		b.WriteString("```diff\n")
		b.WriteString(truncateText(patch, maxEvalPatchChars))
		b.WriteString("\n```\n")
	}

	b.WriteString("\nPops AI Coaching Transcript:\n")
	if len(transcript) == 0 {
		b.WriteString("(Student did not use Pops during this session.)\n")
	} else {
		var tb strings.Builder
		for i, msg := range transcript {
			speaker := "Student"
			if msg.Role == "assistant" {
				speaker = "Pops"
			}
			fmt.Fprintf(&tb, "[%d] %s: %s\n", i+1, speaker, strings.TrimSpace(msg.Content))
		}
		b.WriteString(truncateText(tb.String(), maxEvalTranscriptChars))
		b.WriteString("\n")
	}

	return b.String()
}

// ParseEvaluation parses the raw LLM response into a CodingEvaluation using the shared practice parser.
func ParseEvaluation(raw string) *CodingEvaluation {
	score, subscores, verdict, _, md := practice.ParseEvaluationResponse(raw)
	if strings.TrimSpace(verdict) == "" || verdict == "Completed" {
		verdict = "Evaluated"
	}
	return &CodingEvaluation{
		Status:    "ready",
		Score:     score,
		Verdict:   verdict,
		Subscores: subscores,
		Markdown:  strings.TrimSpace(md),
		UpdatedAt: time.Now().UTC(),
	}
}

// EvaluationPath returns the canonical path for evaluation.json inside a session directory.
func EvaluationPath(sessionDir string) string {
	return filepath.Join(sessionDir, "evaluation.json")
}

// SaveEvaluation atomically persists evaluation.json inside sessionDir.
func SaveEvaluation(sessionDir string, eval *CodingEvaluation) error {
	if sessionDir == "" || eval == nil {
		return nil
	}
	if err := os.MkdirAll(sessionDir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(eval, "", "  ")
	if err != nil {
		return err
	}
	tmp := EvaluationPath(sessionDir) + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, EvaluationPath(sessionDir))
}

// LoadEvaluation reads evaluation.json from sessionDir if present.
func LoadEvaluation(sessionDir string) *CodingEvaluation {
	if sessionDir == "" {
		return nil
	}
	raw, err := os.ReadFile(EvaluationPath(sessionDir))
	if err != nil {
		return nil
	}
	var eval CodingEvaluation
	if err := json.Unmarshal(raw, &eval); err != nil {
		return nil
	}
	if eval.Subscores == nil {
		eval.Subscores = []models.PracticeSubscore{}
	}
	return &eval
}
