package main

import (
	"net/http/httptest"
	"path/filepath"
	"testing"

	"placement-tracker/internal/db"
	"placement-tracker/internal/models"
	"placement-tracker/internal/server"
)

func TestRemoteClientEndToEnd(t *testing.T) {
	dir := t.TempDir()
	database, err := db.Open(filepath.Join(dir, "placements.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer database.Close()

	repo := db.NewRepository(database, dir)
	srv := server.NewServer(repo, filepath.Join(dir, "profile.json"), "127.0.0.1", 0)
	defer srv.Close()

	httpSrv := httptest.NewServer(srv.Handler())
	defer httpSrv.Close()

	client := newRemoteClient(httpSrv.URL)

	if err := client.Health(); err != nil {
		t.Fatalf("Health: %v", err)
	}

	// Record new placement
	created, updated, err := client.Record(&models.Placement{
		CompanyName:        "Cloudflare",
		Role:               "Systems Intern",
		EligibilityVerdict: models.VerdictEligible,
		MatchScore:         92,
	}, "agent")
	if err != nil {
		t.Fatalf("Record create: %v", err)
	}
	if updated || created.ID == 0 {
		t.Fatalf("expected created placement, got updated=%v id=%d", updated, created.ID)
	}

	// Upsert same company+role via Record
	upserted, wasUpdated, err := client.Record(&models.Placement{
		CompanyName: "Cloudflare",
		Role:        "Systems Intern",
		OADate:      "2026-12-20",
	}, "agent")
	if err != nil || !wasUpdated || upserted.ID != created.ID || upserted.OADate != "2026-12-20" {
		t.Fatalf("unexpected upsert result: err=%v updated=%v p=%+v", err, wasUpdated, upserted)
	}

	// List & Get
	list, err := client.List("All", "Cloudflare")
	if err != nil || len(list) != 1 {
		t.Fatalf("List: err=%v len=%d", err, len(list))
	}
	got, err := client.Get(created.ID)
	if err != nil || got.CompanyName != "Cloudflare" {
		t.Fatalf("Get: err=%v got=%+v", err, got)
	}

	// Status & Notes
	if err := client.UpdateStatus(created.ID, models.StatusApplied, "Applied online"); err != nil {
		t.Fatalf("UpdateStatus: %v", err)
	}
	if err := client.UpdateNotes(created.ID, "Review networking basics"); err != nil {
		t.Fatalf("UpdateNotes: %v", err)
	}
	gotAfter, err := client.Get(created.ID)
	if err != nil || gotAfter.Status != models.StatusApplied || gotAfter.Notes != "Review networking basics" {
		t.Fatalf("unexpected state after status/notes: %+v err=%v", gotAfter, err)
	}

	// Sync & Sync check
	if err := client.Sync(false); err != nil {
		t.Fatalf("Sync: %v", err)
	}
	if err := client.Sync(true); err != nil {
		t.Fatalf("Sync check: %v", err)
	}
}
