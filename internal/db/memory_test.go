package db

import (
	"path/filepath"
	"strings"
	"testing"

	"placement-tracker/internal/models"
)

func TestCandidateMemoryCRUDAndSubjectMerge(t *testing.T) {
	dir := t.TempDir()
	database, err := Open(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer database.Close()

	repo := NewRepository(database, dir)

	// 1. Create initial project memory via UpsertMemoryBySubject
	first, merged, err := repo.UpsertMemoryBySubject(&models.CandidateMemory{
		Category: models.MemoryProject,
		Subject:  "Distributed Rate Limiter",
		Summary:  "Built a token-bucket rate limiter in Go backed by Redis.",
		Details: models.MemoryDetails{
			TechStack:     []string{"Go", "Redis"},
			Architecture:  "API gateway middleware calls Redis Lua script.",
			UserOwnership: "Designed Lua script and Go client.",
			Metrics:       []string{"10k RPS"},
		},
		FollowUps:  []string{"How do you handle Redis failover?"},
		WeakSpots:  []string{"Did not specify clock-skew mitigation."},
		SourceType: "mock_interview",
		SourceID:   "iv-1",
	})
	if err != nil {
		t.Fatalf("initial upsert: %v", err)
	}
	if merged {
		t.Fatalf("expected initial upsert merged=false")
	}
	if first.ID == "" || first.NormalizedSubject != "distributed rate limiter" {
		t.Fatalf("unexpected initial memory: %+v", first)
	}

	// 2. Upsert again with punctuation/case variation -> should merge cleanly
	second, merged, err := repo.UpsertMemoryBySubject(&models.CandidateMemory{
		Category: models.MemoryProject,
		Subject:  "distributed-rate-limiter!",
		Summary:  "Added local in-memory fallback when Redis times out.",
		Details: models.MemoryDetails{
			TechStack:        []string{"redis", "Prometheus"},
			TradeOffs:        []string{"Chose eventual consistency over strict global lock during Redis outage"},
			BugsOrChallenges: []string{"Fixed hot-key contention using key sharding"},
		},
		FollowUps:  []string{"How does key sharding affect token accuracy?"},
		Pinned:     true,
		SourceType: "practice",
		SourceID:   "pr-1",
	})
	if err != nil {
		t.Fatalf("merge upsert: %v", err)
	}
	if !merged || second.ID != first.ID {
		t.Fatalf("expected merge into %s, got merged=%v id=%s", first.ID, merged, second.ID)
	}
	if !strings.Contains(second.Summary, "token-bucket") || !strings.Contains(second.Summary, "fallback") {
		t.Fatalf("expected merged summary, got %q", second.Summary)
	}
	if len(second.Details.TechStack) != 3 { // Go, Redis, Prometheus (case-insensitive dedup)
		t.Fatalf("expected 3 deduplicated tech items, got %+v", second.Details.TechStack)
	}
	if len(second.FollowUps) != 2 || !second.Pinned {
		t.Fatalf("expected 2 follow-ups and pinned=true, got %+v", second)
	}

	// 3. Stats & search
	stats, err := repo.GetMemoryStats()
	if err != nil {
		t.Fatalf("GetMemoryStats: %v", err)
	}
	if stats.Total != 1 || stats.Projects != 1 || stats.FollowUps != 2 || stats.Pinned != 1 {
		t.Fatalf("unexpected stats: %+v", stats)
	}

	list, err := repo.ListMemories("project", "lua", true, false, 10)
	if err != nil || len(list) != 1 {
		t.Fatalf("expected 1 search result for lua, got %d (err=%v)", len(list), err)
	}

	// 4. Update & Delete
	second.Archived = true
	if err := repo.UpdateMemory(second); err != nil {
		t.Fatalf("UpdateMemory: %v", err)
	}
	activeList, err := repo.ListMemories("", "", false, false, 10)
	if err != nil || len(activeList) != 0 {
		t.Fatalf("expected 0 active memories after archive, got %d", len(activeList))
	}
	if err := repo.DeleteMemory(second.ID); err != nil {
		t.Fatalf("DeleteMemory: %v", err)
	}
}
