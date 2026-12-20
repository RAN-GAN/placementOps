package memory

import (
	"strings"
	"testing"

	"placement-tracker/internal/models"
)

func TestBuildLearnedMemoryPromptBlockPrioritizesPinnedAndRelevant(t *testing.T) {
	items := []models.CandidateMemory{
		{
			ID:        "m1",
			Category:  models.MemoryFact,
			Subject:   "Graduation timeline",
			Summary:   "Graduating in May 2027.",
		},
		{
			ID:        "m2",
			Category:  models.MemoryProject,
			Subject:   "StreamForge Kafka Pipeline",
			Summary:   "Built an event ingestion service processing 25k events/sec.",
			Details: models.MemoryDetails{
				TechStack:        []string{"Go", "Kafka", "ClickHouse"},
				Architecture:     "Partitioned consumer group batch-inserts into ClickHouse.",
				UserOwnership:    "Owned consumer backpressure and dead-letter queue.",
				Metrics:          []string{"25k events/s", "p99 18ms"},
				TradeOffs:        []string{"At-least-once delivery with idempotent keys"},
				BugsOrChallenges: []string{"OOM crash during rebalance"},
			},
			WeakSpots: []string{"Unclear on exact ClickHouse deduplication window."},
			FollowUps: []string{"How do you prevent duplicate rows on consumer rebalance?"},
			Pinned:    true,
		},
		{
			ID:       "m3",
			Category: models.MemoryProject,
			Subject:  "Archived toy project",
			Summary:  "Should not appear.",
			Archived: true,
		},
	}

	out := BuildLearnedMemoryPromptBlock(items, "Projects & Resume Deep-Dive", 4000)
	if !strings.Contains(out, "[PINNED] [PROJECT] StreamForge Kafka Pipeline") {
		t.Fatalf("expected pinned project in prompt block, got:\n%s", out)
	}
	if !strings.Contains(out, "How do you prevent duplicate rows on consumer rebalance?") {
		t.Fatalf("expected open follow-up question, got:\n%s", out)
	}
	if strings.Contains(out, "Archived toy project") {
		t.Fatalf("archived memory should be excluded, got:\n%s", out)
	}
}

func TestBuildLiveWorkingMemoryMarkdownAndRecap(t *testing.T) {
	turns := []models.InterviewTurn{
		{Speaker: "candidate", Text: "Hello, I am ready."},
		{Speaker: "candidate", Text: "I built a distributed cache in Go using consistent hashing and Raft for metadata coordination across 5 nodes."},
		{Speaker: "interviewer", Text: "How does your Raft group handle split brain?"},
		{Speaker: "candidate", Text: "Yes."},
		{Speaker: "candidate", Text: "We require a strict majority quorum of 3 nodes and lease-based leader reads with monotonic clocks."},
	}

	md := BuildLiveWorkingMemoryMarkdown(nil, []string{"Project uses 5-node Raft cluster"}, turns)
	if !strings.Contains(md, "Project uses 5-node Raft cluster") {
		t.Fatalf("expected pinned fact in live markdown, got:\n%s", md)
	}
	if !strings.Contains(md, "consistent hashing") || !strings.Contains(md, "majority quorum") {
		t.Fatalf("expected substantive candidate statements, got:\n%s", md)
	}
	if strings.Contains(md, "- Yes.") || strings.Contains(md, "Hello, I am ready.") {
		t.Fatalf("expected trivial acknowledgements to be filtered, got:\n%s", md)
	}

	recap := BuildSessionTurnRecap(turns, []string{"Targets 10k QPS"}, 2000)
	if !strings.Contains(recap, "Targets 10k QPS") || !strings.Contains(recap, "consistent hashing") {
		t.Fatalf("unexpected recap:\n%s", recap)
	}
}

func TestParseExtractionResponse(t *testing.T) {
	raw := "Here is the extracted memory:\n```json\n" + `{
		"memories": [
			{
				"matched_existing_id": "mem-123",
				"category": "project",
				"subject": "StreamForge",
				"summary": "Kafka ingestion service in Go.",
				"details": {
					"tech_stack": ["Go", "Kafka"],
					"architecture": "Workers flush batches every 200ms.",
					"user_ownership": "Built the batcher.",
					"metrics": ["25k msg/s"],
					"trade_offs": ["Latency vs throughput"],
					"bugs_or_challenges": ["Rebalance storm"]
				},
				"weak_spots": ["No backpressure math"],
				"follow_ups": ["What happens when ClickHouse slows down?"]
			}
		]
	}` + "\n```"

	mems, err := ParseExtractionResponse(raw, "mock_interview", "iv-99")
	if err != nil {
		t.Fatalf("ParseExtractionResponse failed: %v", err)
	}
	if len(mems) != 1 {
		t.Fatalf("expected 1 memory, got %d", len(mems))
	}
	if mems[0].ID != "mem-123" || mems[0].Subject != "StreamForge" || len(mems[0].FollowUps) != 1 {
		t.Fatalf("unexpected parsed memory: %+v", mems[0])
	}
}
