package codinglab

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRepoChallengeManifestLoads(t *testing.T) {
	path := filepath.Join("..", "..", "challenges", "node-express-boilerplate", "1.0.0", "challenge.yaml")
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("missing challenge manifest at %s: %v", path, err)
	}
	m, err := LoadManifest(path)
	if err != nil {
		t.Fatalf("failed to load repo challenge manifest: %v", err)
	}
	if m.ID != "node-express-boilerplate" || m.Version != "1.0.0" || m.TestRunner.User != "tester" {
		t.Fatalf("unexpected manifest values: %+v", m)
	}
	if len(m.Services) != 2 {
		t.Fatalf("expected 2 services, got %d", len(m.Services))
	}
}
