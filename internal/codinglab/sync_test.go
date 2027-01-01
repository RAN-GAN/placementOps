package codinglab

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const testChallengeYAML = `id: sample-lab
title: Sample Lab
version: 1.0.0
language: javascript
difficulty: beginner
duration_minutes: 30
compose_file: docker-compose.yml
workspace_service: app
workspace_mount: /workspace
services:
  app:
    container_port: 3000
    expose_preview: true
test_runner:
  command: ["echo", "ok"]
  format: jest-json
  report_path: /tmp/report.json
  timeout_seconds: 60
`

func buildTestTarGz(t *testing.T, entries []struct {
	name string
	body string
	typ  byte
}) []byte {
	t.Helper()
	var buf bytes.Buffer
	gzw := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gzw)
	for _, e := range entries {
		typ := e.typ
		if typ == 0 {
			typ = tar.TypeReg
		}
		hdr := &tar.Header{
			Name: e.name,
			Mode: 0o644,
			Size: int64(len(e.body)),
			Typeflag: typ,
		}
		if typ == tar.TypeSymlink {
			hdr.Linkname = "/etc/passwd"
			hdr.Size = 0
		}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatalf("write tar header %s: %v", e.name, err)
		}
		if hdr.Size > 0 {
			if _, err := tw.Write([]byte(e.body)); err != nil {
				t.Fatalf("write tar body %s: %v", e.name, err)
			}
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatalf("close tar: %v", err)
	}
	if err := gzw.Close(); err != nil {
		t.Fatalf("close gzip: %v", err)
	}
	return buf.Bytes()
}

func sha256Hex(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

func TestSyncChallengesHappyPathAndUpToDate(t *testing.T) {
	archive := buildTestTarGz(t, []struct {
		name string
		body string
		typ  byte
	}{
		{name: "sample-lab/1.0.0/challenge.yaml", body: testChallengeYAML},
		{name: "sample-lab/1.0.0/docker-compose.yml", body: "services: {}\n"},
	})
	sum := sha256Hex(archive)
	archiveHits := 0

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/challenges.sha256":
			_, _ = w.Write([]byte(sum + "  challenges.tar.gz\n"))
		case "/challenges.tar.gz":
			archiveHits++
			_, _ = w.Write(archive)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dataDir := t.TempDir()
	res, err := SyncChallenges(context.Background(), SyncConfig{
		DataDir:    dataDir,
		BaseURL:    srv.URL,
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("SyncChallenges failed: %v", err)
	}
	if !res.Updated || res.UpToDate || res.Count != 1 || res.SHA256 != sum {
		t.Fatalf("unexpected sync result: %+v", res)
	}
	if archiveHits != 1 {
		t.Fatalf("expected 1 archive download, got %d", archiveHits)
	}

	// Verify registry sees the synced challenge.
	list, err := NewRegistry(filepath.Join(dataDir, "challenges")).List()
	if err != nil || len(list) != 1 || list[0].ID != "sample-lab" {
		t.Fatalf("unexpected registry list: %v, err=%v", list, err)
	}

	// Second call skips archive download when checksum matches.
	res2, err := SyncChallenges(context.Background(), SyncConfig{
		DataDir:    dataDir,
		BaseURL:    srv.URL,
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("second SyncChallenges failed: %v", err)
	}
	if res2.Updated || !res2.UpToDate || res2.Count != 1 {
		t.Fatalf("unexpected second sync result: %+v", res2)
	}
	if archiveHits != 1 {
		t.Fatalf("expected archive download to be skipped when up to date, got %d hits", archiveHits)
	}
}

func TestSyncChallengesRejectsChecksumMismatch(t *testing.T) {
	archive := buildTestTarGz(t, []struct {
		name string
		body string
		typ  byte
	}{
		{name: "sample-lab/1.0.0/challenge.yaml", body: testChallengeYAML},
	})
	badSum := strings.Repeat("0", 64)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/challenges.sha256":
			_, _ = w.Write([]byte(badSum + "  challenges.tar.gz\n"))
		case "/challenges.tar.gz":
			_, _ = w.Write(archive)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dataDir := t.TempDir()
	_, err := SyncChallenges(context.Background(), SyncConfig{
		DataDir:    dataDir,
		BaseURL:    srv.URL,
		HTTPClient: srv.Client(),
	})
	if err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatalf("expected checksum mismatch error, got: %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(dataDir, "challenges")); !os.IsNotExist(statErr) {
		t.Fatalf("challenges dir should not exist after failed sync")
	}
}

func TestSyncChallengesRejectsTraversalAndSymlink(t *testing.T) {
	cases := []struct {
		name string
		ent  []struct {
			name string
			body string
			typ  byte
		}
	}{
		{
			name: "dotdot traversal",
			ent: []struct {
				name string
				body string
				typ  byte
			}{
				{name: "../evil.txt", body: "boom"},
			},
		},
		{
			name: "symlink",
			ent: []struct {
				name string
				body string
				typ  byte
			}{
				{name: "sample-lab/1.0.0/link", typ: tar.TypeSymlink},
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			archive := buildTestTarGz(t, tc.ent)
			sum := sha256Hex(archive)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/challenges.sha256":
					_, _ = w.Write([]byte(sum + "\n"))
				case "/challenges.tar.gz":
					_, _ = w.Write(archive)
				default:
					http.NotFound(w, r)
				}
			}))
			defer srv.Close()

			_, err := SyncChallenges(context.Background(), SyncConfig{
				DataDir:    t.TempDir(),
				BaseURL:    srv.URL,
				HTTPClient: srv.Client(),
			})
			if err == nil {
				t.Fatalf("expected error for %s, got nil", tc.name)
			}
		})
	}
}

func challengeYAMLWith(id, version, title string) string {
	return "id: " + id + "\n" +
		"title: " + title + "\n" +
		"version: " + version + "\n" +
		"language: javascript\n" +
		"difficulty: beginner\n" +
		"duration_minutes: 30\n" +
		"compose_file: docker-compose.yml\n" +
		"workspace_service: app\n" +
		"workspace_mount: /workspace\n" +
		"services:\n" +
		"  app:\n" +
		"    container_port: 3000\n" +
		"    expose_preview: true\n" +
		"test_runner:\n" +
		"  command: [\"echo\", \"ok\"]\n" +
		"  format: jest-json\n" +
		"  report_path: /tmp/report.json\n" +
		"  timeout_seconds: 60\n"
}

func writeLocalChallenge(t *testing.T, root, folder, version, id, title string) string {
	t.Helper()
	dir := filepath.Join(root, folder, version)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", dir, err)
	}
	if err := os.WriteFile(filepath.Join(dir, "challenge.yaml"), []byte(challengeYAMLWith(id, version, title)), 0o644); err != nil {
		t.Fatalf("write challenge.yaml: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "docker-compose.yml"), []byte("services: {}\n"), 0o644); err != nil {
		t.Fatalf("write docker-compose.yml: %v", err)
	}
	return dir
}

func TestSyncChallengesPreservesUserChallengesAndUpdatesManaged(t *testing.T) {
	type entry = struct {
		name string
		body string
		typ  byte
	}
	var archive []byte
	var sum string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/challenges.sha256":
			_, _ = w.Write([]byte(sum + "  challenges.tar.gz\n"))
		case "/challenges.tar.gz":
			_, _ = w.Write(archive)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dataDir := t.TempDir()
	chRoot := filepath.Join(dataDir, "challenges")

	// Pre-populate:
	// 1. A custom user challenge with its own ID.
	writeLocalChallenge(t, chRoot, "user-custom-lab", "1.0.0", "user-custom-lab", "User Custom Lab")
	// 2. A custom user version of an existing remote challenge ID.
	writeLocalChallenge(t, chRoot, "sample-lab", "9.9.9", "sample-lab", "User Custom Version")
	// 3. A user-added challenge colliding with an upcoming remote id@version.
	writeLocalChallenge(t, chRoot, "collide-lab", "1.0.0", "collide-lab", "User Collide Original")
	// 4. A user-added challenge in a different folder name colliding on id@version.
	writeLocalChallenge(t, chRoot, "my-alias-folder", "1.0.0", "alias-lab", "User Alias Original")
	// 5. A top-level user file.
	if err := os.WriteFile(filepath.Join(chRoot, "README.local.md"), []byte("keep me\n"), 0o644); err != nil {
		t.Fatalf("write README.local.md: %v", err)
	}

	// First remote sync publishes sample-lab@1.0.0, collide-lab@1.0.0, alias-lab@1.0.0.
	archive = buildTestTarGz(t, []entry{
		{name: "sample-lab/1.0.0/challenge.yaml", body: challengeYAMLWith("sample-lab", "1.0.0", "Remote Sample v1")},
		{name: "sample-lab/1.0.0/docker-compose.yml", body: "services: {}\n"},
		{name: "collide-lab/1.0.0/challenge.yaml", body: challengeYAMLWith("collide-lab", "1.0.0", "Remote Collide")},
		{name: "collide-lab/1.0.0/docker-compose.yml", body: "services: {}\n"},
		{name: "alias-lab/1.0.0/challenge.yaml", body: challengeYAMLWith("alias-lab", "1.0.0", "Remote Alias")},
		{name: "alias-lab/1.0.0/docker-compose.yml", body: "services: {}\n"},
	})
	sum = sha256Hex(archive)

	res, err := SyncChallenges(context.Background(), SyncConfig{
		DataDir:    dataDir,
		BaseURL:    srv.URL,
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("first sync failed: %v", err)
	}
	if !res.Updated || res.Added != 1 || res.Replaced != 0 || res.Skipped != 2 || res.Count != 5 {
		t.Fatalf("unexpected first sync result: %+v", res)
	}

	// Second remote sync updates managed sample-lab@1.0.0 and adds sample-lab@1.1.0.
	archive = buildTestTarGz(t, []entry{
		{name: "sample-lab/1.0.0/challenge.yaml", body: challengeYAMLWith("sample-lab", "1.0.0", "Remote Sample v2")},
		{name: "sample-lab/1.0.0/docker-compose.yml", body: "services: {}\n"},
		{name: "sample-lab/1.1.0/challenge.yaml", body: challengeYAMLWith("sample-lab", "1.1.0", "Remote Sample 1.1")},
		{name: "sample-lab/1.1.0/docker-compose.yml", body: "services: {}\n"},
		{name: "collide-lab/1.0.0/challenge.yaml", body: challengeYAMLWith("collide-lab", "1.0.0", "Remote Collide v2")},
		{name: "collide-lab/1.0.0/docker-compose.yml", body: "services: {}\n"},
		{name: "alias-lab/1.0.0/challenge.yaml", body: challengeYAMLWith("alias-lab", "1.0.0", "Remote Alias v2")},
		{name: "alias-lab/1.0.0/docker-compose.yml", body: "services: {}\n"},
	})
	sum = sha256Hex(archive)

	res2, err := SyncChallenges(context.Background(), SyncConfig{
		DataDir:    dataDir,
		BaseURL:    srv.URL,
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("second sync failed: %v", err)
	}
	if !res2.Updated || res2.Added != 1 || res2.Replaced != 1 || res2.Skipped != 2 || res2.Count != 6 {
		t.Fatalf("unexpected second sync result: %+v", res2)
	}

	reg := NewRegistry(chRoot)
	checkTitle := func(id, ver, want string) {
		t.Helper()
		m, err := reg.Get(id, ver)
		if err != nil {
			t.Fatalf("get %s@%s failed: %v", id, ver, err)
		}
		if m.Title != want {
			t.Fatalf("%s@%s title = %q, want %q", id, ver, m.Title, want)
		}
	}
	checkTitle("user-custom-lab", "1.0.0", "User Custom Lab")
	checkTitle("sample-lab", "9.9.9", "User Custom Version")
	checkTitle("collide-lab", "1.0.0", "User Collide Original")
	checkTitle("alias-lab", "1.0.0", "User Alias Original")
	checkTitle("sample-lab", "1.0.0", "Remote Sample v2")
	checkTitle("sample-lab", "1.1.0", "Remote Sample 1.1")

	if data, err := os.ReadFile(filepath.Join(chRoot, "README.local.md")); err != nil || string(data) != "keep me\n" {
		t.Fatalf("expected README.local.md preserved, got %q, err=%v", string(data), err)
	}

	// Forced sync refreshes remote-matching entries but still keeps user-only challenges and files.
	res3, err := SyncChallenges(context.Background(), SyncConfig{
		DataDir:    dataDir,
		BaseURL:    srv.URL,
		HTTPClient: srv.Client(),
		Force:      true,
	})
	if err != nil {
		t.Fatalf("forced sync failed: %v", err)
	}
	if res3.Count != 6 {
		t.Fatalf("expected 6 challenges after forced sync, got %+v", res3)
	}
	checkTitle("user-custom-lab", "1.0.0", "User Custom Lab")
	checkTitle("sample-lab", "9.9.9", "User Custom Version")
	checkTitle("alias-lab", "1.0.0", "User Alias Original")
}

func TestSyncChallengesDevCheckoutGuardOnlyWhenNonEmpty(t *testing.T) {
	type entry = struct {
		name string
		body string
		typ  byte
	}
	archive := buildTestTarGz(t, []entry{
		{name: "sample-lab/1.0.0/challenge.yaml", body: testChallengeYAML},
		{name: "sample-lab/1.0.0/docker-compose.yml", body: "services: {}\n"},
	})
	sum := sha256Hex(archive)
	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/challenges.sha256":
			hits++
			_, _ = w.Write([]byte(sum + "  challenges.tar.gz\n"))
		case "/challenges.tar.gz":
			_, _ = w.Write(archive)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	// Empty challenges/ inside a repo checkout (go.mod present) should still sync.
	emptyRepo := t.TempDir()
	if err := os.WriteFile(filepath.Join(emptyRepo, "go.mod"), []byte("module example\n"), 0o644); err != nil {
		t.Fatalf("write go.mod: %v", err)
	}
	res, err := SyncChallenges(context.Background(), SyncConfig{
		DataDir:    emptyRepo,
		BaseURL:    srv.URL,
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("sync on empty dev checkout failed: %v", err)
	}
	if !res.Updated || res.Count != 1 || hits != 1 {
		t.Fatalf("expected sync on empty dev checkout, got res=%+v hits=%d", res, hits)
	}

	// Non-empty challenges/ inside a repo checkout should skip remote fetch when !Force.
	hitsBefore := hits
	res2, err := SyncChallenges(context.Background(), SyncConfig{
		DataDir:    emptyRepo,
		BaseURL:    srv.URL,
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("sync on populated dev checkout failed: %v", err)
	}
	if res2.Updated || !res2.UpToDate || res2.Count != 1 || hits != hitsBefore {
		t.Fatalf("expected dev checkout guard to skip remote fetch, got res=%+v hits=%d (was %d)", res2, hits, hitsBefore)
	}
}
