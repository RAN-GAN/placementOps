package practice

import (
	"strings"
	"testing"

	"placement-tracker/internal/models"
)

func TestCatalogCompleteness(t *testing.T) {
	mods := Catalog()
	if len(mods) != 8 {
		t.Fatalf("expected 8 modules, got %d", len(mods))
	}
	expected := []models.PracticeModuleID{
		models.ModuleCommunication,
		models.ModulePublicSpeaking,
		models.ModuleGroupDiscussion,
		models.ModuleInterviewEtiquette,
		models.ModuleCriticalThinking,
		models.ModuleTeamwork,
		models.ModuleLeadership,
		models.ModuleProfessionalWriting,
	}
	for _, id := range expected {
		mod, ok := LookupModule(id)
		if !ok {
			t.Fatalf("missing module %q", id)
		}
		if len(mod.Activities) == 0 || len(mod.RubricCriteria) == 0 {
			t.Fatalf("module %q missing activities or rubric", id)
		}
	}
}

func TestBuildPromptsAndMetrics(t *testing.T) {
	gdMod, _ := LookupModule(models.ModuleGroupDiscussion)
	gdAct := LookupActivity(gdMod, "gd_campus")
	sess := &models.PracticeSession{
		ID:         "pr-1",
		ModuleID:   models.ModuleGroupDiscussion,
		Topic:      "AI automation in hiring",
		Difficulty: "standard",
	}
	voicePrompt := BuildVoicePrompt(gdMod, gdAct, sess, ContextBundle{ProfileSummary: "B.Tech CSE"})
	if !strings.Contains(voicePrompt, "[Moderator]") || !strings.Contains(voicePrompt, "[END_INTERVIEW]") {
		t.Fatalf("expected GD persona tags and END_INTERVIEW marker in voice prompt")
	}

	turns := []models.PracticeTurn{
		{Speaker: "moderator", Text: "Welcome to the GD.", Timestamp: 1},
		{Speaker: "candidate", Text: "Um I think basically AI improves screening speed.", Timestamp: 2},
		{Speaker: "candidate", Text: "You know we should still audit bias.", Timestamp: 3},
	}
	metrics := ComputeTranscriptMetrics(turns)
	if metrics.CandidateTurns != 2 || metrics.TotalWords != 15 || metrics.FillerCount < 3 {
		t.Fatalf("unexpected transcript metrics: %+v", metrics)
	}
}

func TestParseEvaluationResponse(t *testing.T) {
	raw := "```json\n{\"overall_score\": 84, \"verdict\": \"Strong\", \"subscores\": [{\"criterion\": \"Clarity\", \"score\": 86, \"note\": \"Crisp.\"}], \"improved_draft\": \"Subject: Follow-up\\n\\nHi team,\"}\n```\n\n### Overall Assessment\nWell structured."
	score, subs, verdict, draft, md := ParseEvaluationResponse(raw)
	if score != 84 || verdict != "Strong" || len(subs) != 1 || !strings.Contains(draft, "Subject: Follow-up") {
		t.Fatalf("unexpected parse result: score=%d verdict=%q subs=%+v draft=%q", score, verdict, subs, draft)
	}
	if !strings.HasPrefix(md, "### Overall Assessment") {
		t.Fatalf("expected cleaned markdown, got %q", md)
	}
}

func TestPromptGeneratorAndSoftDeduplication(t *testing.T) {
	mod, _ := LookupModule(models.ModuleCriticalThinking)
	act := LookupActivity(mod, "situational_judgement")
	sys, prompt := BuildPromptGeneratorRequest(
		mod,
		act,
		"Challenging",
		"Fintech payments domain",
		ContextBundle{RecentTopics: []string{"Payment webhook retries dropping silently after deploy"}},
		[]string{"Designing rate limiters for partner APIs"},
		3,
	)
	if sys == "" || !strings.Contains(prompt, "Payment webhook retries") || !strings.Contains(prompt, "Designing rate limiters") {
		t.Fatalf("expected avoid list in prompt generator request, got:\n%s", prompt)
	}

	raw := "```json\n{\"topics\": [\"Payment webhook retries dropping silently right after deploy\", \"Reconciling ledger drift when settlement batch stalls midway\", \"Handling conflicting compliance constraints during a regional outage\"]}\n```"
	avoid := []string{"Payment webhook retries dropping silently after deploy"}
	topics := ParseGeneratedTopics(raw, avoid, 3)
	if len(topics) != 2 {
		t.Fatalf("expected near-duplicate filtered out leaving 2 fresh topics, got %d: %v", len(topics), topics)
	}
	for _, tp := range topics {
		if strings.Contains(tp, "webhook retries") {
			t.Fatalf("near-duplicate topic should have been filtered: %q", tp)
		}
	}
}

func TestBriefGeneratorParsingAndWarmPrompt(t *testing.T) {
	raw := "```json\n{\"briefs\": [{\"title\": \"Checkout latency spike after Redis TTL change\", \"setting\": \"Friday 6pm during flash sale, p99 jumped from 180ms to 2.4s.\", \"persona_name\": \"Priya Nair\", \"persona_role\": \"Engineering Manager\", \"candidate_role\": \"Backend Intern\", \"stakes\": \"Checkout conversion dropped 14%\", \"constraints\": [\"No rollback binary for worker-v3\"], \"opening_line\": \"Hey, p99 just hit 2.4s on checkout—walk me through your first step.\"}]}\n```"
	briefs := ParseGeneratedBriefs(raw, nil, 3)
	if len(briefs) != 1 || briefs[0].PersonaName != "Priya Nair" || briefs[0].OpeningLine == "" {
		t.Fatalf("expected parsed structured brief, got %+v", briefs)
	}

	mod, _ := LookupModule(models.ModuleCriticalThinking)
	act := LookupActivity(mod, "root_cause_case")
	sess := &models.PracticeSession{
		ID:           "pr-rca",
		ModuleID:     mod.ID,
		ActivityType: act.ID,
		Topic:        briefs[0].Title,
		Brief:        &briefs[0],
		Turns: []models.PracticeTurn{
			{Speaker: "stakeholder", Label: "Priya Nair", Text: briefs[0].OpeningLine},
		},
	}
	sys := BuildScenarioSystemPreamble(mod, act, sess, ContextBundle{})
	if !strings.Contains(sys, "Priya Nair (Engineering Manager)") || !strings.Contains(sys, "ROOT-CAUSE CASE INVESTIGATION RULES") {
		t.Fatalf("expected persona & RCA rules in preamble:\n%s", sys)
	}

	warm := BuildScenarioTurnPromptWithWarm(sess, "Let's check Redis hit rate and eviction rate first.", true)
	if strings.Contains(warm, "Conversation so far:") || !strings.Contains(warm, "Redis hit rate") {
		t.Fatalf("expected warm turn prompt to omit full history, got:\n%s", warm)
	}

	eval := BuildEvaluatorPrompt(mod, act, sess, nil)
	if !strings.Contains(eval, "EVIDENCE REQUIREMENT") || !strings.Contains(eval, "Priya Nair") {
		t.Fatalf("expected calibrated evidence requirement & dossier in evaluator prompt:\n%s", eval)
	}
}
