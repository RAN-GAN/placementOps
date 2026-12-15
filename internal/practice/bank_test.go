package practice

import (
	"testing"

	"placement-tracker/internal/models"
)

func TestEmbeddedTopicBankCompleteness(t *testing.T) {
	total := BankSize()
	if total < 2500 {
		t.Fatalf("expected large pre-generated topic bank (>=2500 entries), got %d", total)
	}

	for _, mod := range Catalog() {
		for _, act := range mod.Activities {
			cnt := ActivityBankSize(mod.ID, act.ID)
			if cnt < 50 {
				t.Fatalf("expected >=50 pre-generated scenarios for %s/%s, got %d", mod.ID, act.ID, cnt)
			}

			briefs := PickRandomBriefs(mod.ID, act.ID, "Standard", "", nil, 3)
			if len(briefs) != 3 {
				t.Fatalf("expected 3 briefs for %s/%s, got %d", mod.ID, act.ID, len(briefs))
			}
			for i, br := range briefs {
				if br.Title == "" || br.Setting == "" {
					t.Fatalf("incomplete brief[%d] for %s/%s: %+v", i, mod.ID, act.ID, br)
				}
				if mod.ID == models.ModuleGroupDiscussion && br.OpeningLine == "" {
					t.Fatalf("expected GD opening_line for %s/%s", mod.ID, act.ID)
				}
				if mod.ID == models.ModuleProfessionalWriting && br.Recipient == "" {
					t.Fatalf("expected recipient for writing brief %s/%s", mod.ID, act.ID)
				}
			}
		}
	}
}

func TestPickRandomBriefsRespectsAvoidListAndDriveAffinity(t *testing.T) {
	modID := models.ModuleCriticalThinking
	actID := "root_cause_case"

	firstBatch := PickRandomBriefs(modID, actID, "Challenging", "Fintech payments backend", nil, 3)
	if len(firstBatch) != 3 {
		t.Fatalf("expected 3 briefs, got %d", len(firstBatch))
	}

	avoid := make([]string, 0, len(firstBatch))
	for _, b := range firstBatch {
		avoid = append(avoid, b.Title)
	}

	secondBatch := PickRandomBriefs(modID, actID, "Challenging", "Fintech payments backend", avoid, 3)
	if len(secondBatch) != 3 {
		t.Fatalf("expected 3 fresh briefs, got %d", len(secondBatch))
	}
	for _, b := range secondBatch {
		for _, prev := range avoid {
			if b.Title == prev {
				t.Fatalf("avoided topic repeated: %q", prev)
			}
		}
	}
}
