package codinglab

import (
	"strings"
	"testing"
	"time"
)

func TestBuildAndParseEvaluation(t *testing.T) {
	start := time.Date(2026, 12, 28, 10, 0, 0, 0, time.UTC)
	sub := start.Add(22 * time.Minute)
	sess := &Session{
		ID:               "cl-eval1",
		ChallengeID:      "react-shopping-cart",
		ChallengeTitle:   "React Shopping Cart — Discounts & State",
		ChallengeVersion: "1.1.0",
		Language:         "typescript",
		Difficulty:       "intermediate",
		State:            StateSubmitted,
		DurationMinutes:  45,
		StartedAt:        &start,
		SubmittedAt:      &sub,
		Brief:            "Fix discount and subtotal calculations.",
	}
	attempts := []*TestAttempt{
		{Attempt: 1, Passed: 66, Failed: 3, Total: 69, DurationMS: 5200},
		{Attempt: 2, Passed: 69, Failed: 0, Total: 69, DurationMS: 4900},
	}
	transcript := []AssistantMessage{
		{Role: "user", Content: "why is subtotal 37?", CreatedAt: start.Add(5 * time.Minute)},
		{Role: "assistant", Content: "Trace what reaches selectCartSubtotal when the cart is empty.", CreatedAt: start.Add(5 * time.Minute)},
	}
	patch := "diff --git a/src/app/store/cartSlice.ts b/src/app/store/cartSlice.ts\n-subTotal + cartItem.price\n+subTotal + cartItem.quantity * cartItem.price\n"

	prompt := BuildEvaluationPrompt(sess, attempts, patch, nil, transcript)
	for _, want := range []string{
		"React Shopping Cart — Discounts & State",
		"#1: 66 passed, 3 failed",
		"#2: 69 passed, 0 failed",
		"cartItem.quantity * cartItem.price",
		"why is subtotal 37?",
		"Trace what reaches selectCartSubtotal",
	} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("expected evaluation prompt to contain %q, got:\n%s", want, prompt)
		}
	}

	rawResp := "```json\n" +
		`{"overall_score": 82, "verdict": "Solid Solve", "subscores": [{"criterion": "Correctness", "score": 95, "note": "69/69 passed"}, {"criterion": "AI Hint Independence", "score": 70, "note": "Used 1 nudge"}]}` +
		"\n```\n\n### Overall Assessment\nGood work."
	parsed := ParseEvaluation(rawResp)
	if parsed.Status != "ready" || parsed.Score != 82 || parsed.Verdict != "Solid Solve" {
		t.Fatalf("unexpected parsed evaluation: %+v", parsed)
	}
	if len(parsed.Subscores) != 2 || parsed.Subscores[0].Criterion != "Correctness" {
		t.Fatalf("unexpected subscores: %+v", parsed.Subscores)
	}
	if !strings.Contains(parsed.Markdown, "### Overall Assessment") {
		t.Fatalf("expected markdown preserved, got: %q", parsed.Markdown)
	}

	dir := t.TempDir()
	if err := SaveEvaluation(dir, parsed); err != nil {
		t.Fatal(err)
	}
	loaded := LoadEvaluation(dir)
	if loaded == nil || loaded.Score != 82 || loaded.Verdict != "Solid Solve" {
		t.Fatalf("unexpected loaded evaluation: %+v", loaded)
	}
}
