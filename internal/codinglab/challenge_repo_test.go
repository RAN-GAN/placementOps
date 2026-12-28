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

func TestRepoAllChallengesLoad(t *testing.T) {
	reg := NewRegistry(filepath.Join("..", "..", "challenges"))
	list, err := reg.List()
	if err != nil {
		t.Fatalf("failed to list repo challenges: %v", err)
	}

	want := map[string]struct {
		difficulty string
		services   int
	}{
		"node-express-boilerplate@1.0.0":          {"intermediate", 2},
		"node-express-boilerplate@1.1.0":          {"beginner", 2},
		"node-express-boilerplate@1.2.0":          {"intermediate", 2},
		"node-express-boilerplate@2.0.0":          {"advanced", 2},
		"react-shopping-cart@1.0.0":               {"beginner", 1},
		"react-shopping-cart@1.1.0":               {"intermediate", 1},
		"react-shopping-cart@2.0.0":               {"advanced", 1},
		"node-express-postgres-boilerplate@1.0.0": {"beginner", 2},
		"node-express-postgres-boilerplate@1.1.0": {"intermediate", 2},
		"node-express-postgres-boilerplate@2.0.0": {"advanced", 2},
		"spring-boot-tasks@1.0.0":                 {"beginner", 1},
		"spring-boot-tasks@1.1.0":                 {"intermediate", 1},
	}
	if len(list) != len(want) {
		t.Fatalf("expected %d challenge versions, got %d", len(want), len(list))
	}

	seen := make(map[string]bool, len(list))
	for _, m := range list {
		key := m.ID + "@" + m.Version
		exp, ok := want[key]
		if !ok {
			t.Fatalf("unexpected challenge %s", key)
		}
		if m.Difficulty != exp.difficulty {
			t.Fatalf("challenge %s difficulty = %q, want %q", key, m.Difficulty, exp.difficulty)
		}
		if len(m.Services) != exp.services {
			t.Fatalf("challenge %s expected %d services, got %d", key, exp.services, len(m.Services))
		}
		if m.Brief == "" {
			t.Fatalf("challenge %s missing brief", key)
		}
		for _, reqFile := range []string{"Dockerfile", "docker-compose.yml", "bug.patch"} {
			if _, err := os.Stat(filepath.Join(m.Dir, reqFile)); err != nil {
				t.Fatalf("challenge %s missing %s: %v", key, reqFile, err)
			}
		}
		seen[key] = true
	}
	for key := range want {
		if !seen[key] {
			t.Fatalf("missing expected challenge %s", key)
		}
	}
}
