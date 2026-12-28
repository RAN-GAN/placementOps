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
