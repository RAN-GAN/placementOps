package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"placement-tracker/internal/models"
)

func TestHandlePlacementArchiveEndpoint(t *testing.T) {
	srv, _ := newTestServer(t)

	saved, err := srv.repo.AddPlacement(&models.Placement{
		CompanyName: "ClosedInc",
		Role:        "Backend Engineer",
		Status:      models.StatusRejected,
	}, "test")
	if err != nil {
		t.Fatalf("AddPlacement: %v", err)
	}

	endpoint := fmt.Sprintf("/api/placements/%d/archive", saved.ID)

	// GET is rejected.
	recGet := httptest.NewRecorder()
	srv.Handler().ServeHTTP(recGet, httptest.NewRequest(http.MethodGet, endpoint, nil))
	if recGet.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET %s = %d, want 405", endpoint, recGet.Code)
	}

	// PATCH archives the placement.
	recArchive := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPatch, endpoint, bytes.NewBufferString(`{"archived":true}`))
	req.Header.Set("Content-Type", "application/json")
	srv.Handler().ServeHTTP(recArchive, req)
	if recArchive.Code != http.StatusOK {
		t.Fatalf("PATCH %s (true) = %d: %s", endpoint, recArchive.Code, recArchive.Body.String())
	}
	var got models.Placement
	if err := json.Unmarshal(recArchive.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode archived placement: %v", err)
	}
	if !got.Archived {
		t.Fatal("expected Archived=true in response")
	}

	// PATCH restores the placement from archive.
	recUnarchive := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodPatch, endpoint, bytes.NewBufferString(`{"archived":false}`))
	req2.Header.Set("Content-Type", "application/json")
	srv.Handler().ServeHTTP(recUnarchive, req2)
	if recUnarchive.Code != http.StatusOK {
		t.Fatalf("PATCH %s (false) = %d: %s", endpoint, recUnarchive.Code, recUnarchive.Body.String())
	}
	var restored models.Placement
	if err := json.Unmarshal(recUnarchive.Body.Bytes(), &restored); err != nil {
		t.Fatalf("decode restored placement: %v", err)
	}
	if restored.Archived {
		t.Fatal("expected Archived=false after unarchive")
	}
}
