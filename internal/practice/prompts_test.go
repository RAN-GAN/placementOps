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

	commMod, _ := LookupModule(models.ModuleCommunication)
	techAct := LookupActivity(commMod, "technical_clarity")
	commSess := &models.PracticeSession{
		ID:         "pr-comm-1",
		ModuleID:   models.ModuleCommunication,
		Topic:      "Explain database indexing",
		Difficulty: "standard",
	}
	commVoicePrompt := BuildVoicePrompt(commMod, techAct, commSess, ContextBundle{})
	if !strings.Contains(commVoicePrompt, "VOICE COMMUNICATION COACH POLICY") || !strings.Contains(commVoicePrompt, "EXPLAINING SIMPLY") {
		t.Fatalf("expected communication coach policy and technical clarity focus in voice prompt:\n%s", commVoicePrompt)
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

func TestCatalogPublicSpeakingTimings(t *testing.T) {
	mod, ok := LookupModule(models.ModulePublicSpeaking)
	if !ok {
		t.Fatalf("missing public_speaking module")
	}
	imp := LookupActivity(mod, "impromptu_speech")
	if imp.PrepSeconds != 60 || imp.SpeakSeconds != 120 {
		t.Fatalf("expected impromptu_speech 60s prep / 120s speak, got %ds / %ds", imp.PrepSeconds, imp.SpeakSeconds)
	}
	pres := LookupActivity(mod, "structured_presentation")
	if pres.PrepSeconds != 60 || pres.SpeakSeconds != 180 {
		t.Fatalf("expected structured_presentation 60s prep / 180s speak, got %ds / %ds", pres.PrepSeconds, pres.SpeakSeconds)
	}
}

func TestAudioTurnPromptAndParser(t *testing.T) {
	mod, _ := LookupModule(models.ModulePublicSpeaking)
	act := LookupActivity(mod, "impromptu_speech")
	sess := &models.PracticeSession{
		ID:           "pr-ps-1",
		ModuleID:     mod.ID,
		ActivityType: act.ID,
		Topic:        "Why clear writing beats raw coding speed",
		Difficulty:   "Standard",
	}

	sys := BuildAudioTurnSystemPreamble(mod, act, sess, ContextBundle{})
	if !strings.Contains(sys, "[ASK_QUESTIONS]") || !strings.Contains(sys, "read_file") {
		t.Fatalf("expected [ASK_QUESTIONS] and read_file rules in audio preamble:\n%s", sys)
	}

	prompt := BuildAudioTurnPrompt(mod, sess, 120, "Hook -> 3 points -> close", false)
	if !strings.Contains(prompt, "120 seconds") || !strings.Contains(prompt, "Hook -> 3 points -> close") {
		t.Fatalf("expected duration & prep notes in audio turn prompt:\n%s", prompt)
	}

	rawAsk := "```json\n{\"transcript\": \"Um clear writing scales teams faster than raw speed.\", \"delivery_notes\": \"Calm pace, slight hesitation at start.\", \"reply\": \"Great opening hook. [ASK_QUESTIONS] How do you prevent docs from going stale?\", \"ask_questions\": true, \"questions\": [\"How do you prevent docs from going stale?\"], \"completed\": false}\n```"
	parsedAsk := ParseAudioTurnResponse(rawAsk)
	if !parsedAsk.AskQuestions || parsedAsk.Completed || len(parsedAsk.Questions) != 1 || strings.Contains(parsedAsk.Reply, "[ASK_QUESTIONS]") {
		t.Fatalf("unexpected parsed ask_questions result: %+v", parsedAsk)
	}

	rawDone := "```json\n{\"transcript\": \"Writing clarifies trade-offs before coding starts.\", \"delivery_notes\": \"Crisp and confident.\", \"reply\": \"Well-rounded talk!\", \"ask_questions\": false, \"questions\": [], \"completed\": true}\n```"
	parsedDone := ParseAudioTurnResponse(rawDone)
	if parsedDone.AskQuestions || !parsedDone.Completed || parsedDone.Transcript == "" {
		t.Fatalf("unexpected parsed completed result: %+v", parsedDone)
	}

	qaPrompt := BuildPublicSpeakingQAVoicePrompt(mod, act, sess, parsedAsk.Transcript, parsedAsk.Questions, ContextBundle{})
	if !strings.Contains(qaPrompt, "How do you prevent docs from going stale?") || !strings.Contains(qaPrompt, "[END_INTERVIEW]") || !strings.Contains(qaPrompt, "ALREADY delivered") {
		t.Fatalf("unexpected QA voice prompt:\n%s", qaPrompt)
	}

	// Warm audio turn includes working memory recap when candidate already stated details.
	sess.Turns = []models.PracticeTurn{
		{Speaker: "candidate", Label: "You", Text: "I built a Go + Kafka pipeline handling 25k events per second with ClickHouse."},
	}
	warmAudio := BuildAudioTurnPrompt(mod, sess, 45, "", true)
	if !strings.Contains(warmAudio, "Session Working Memory") || !strings.Contains(warmAudio, "25k events per second") {
		t.Fatalf("expected working memory recap in warm audio turn:\n%s", warmAudio)
	}
}
