package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"placement-tracker/internal/codinglab"
)

func newTestCodingLabServer(t *testing.T) (*Server, string) {
	t.Helper()
	dir := t.TempDir()
	chDir := filepath.Join(dir, "challenges", "demo", "1.0.0")
	if err := os.MkdirAll(chDir, 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := `id: demo
title: Demo JS App
version: 1.0.0
language: javascript
difficulty: easy
compose_file: docker-compose.yml
workspace_service: app
workspace_mount: /workspace
services:
  app:
    container_port: 3000
    expose_preview: true
hide_in_explorer:
  - "tests/**"
  - "**/*.test.js"
ignore_paths:
  - node_modules
  - .git
test_runner:
  command: ["npm", "test"]
`
	if err := os.WriteFile(filepath.Join(chDir, "challenge.yaml"), []byte(manifest), 0o644); err != nil {
		t.Fatal(err)
	}

	mgr := codinglab.NewManager(codinglab.ManagerConfig{
		DataDir:       dir,
		ServerPort:    8080,
		ChallengeDirs: []string{filepath.Join(dir, "challenges")},
	})
	t.Cleanup(mgr.Close)

	srv := &Server{
		profilePath:  filepath.Join(dir, "profile.json"),
		host:         "127.0.0.1",
		port:         8080,
		codingLabMgr: mgr,
		previewProxy: codinglab.NewPreviewProxy(mgr.ResolvePreview),
	}
	return srv, dir
}

func TestCodingLabSecurityAndFSJail(t *testing.T) {
	srv, _ := newTestCodingLabServer(t)
	handler := srv.Handler()

	// 1. Cross-origin request must be rejected with 403 and no wildcard CORS header.
	reqEvil := httptest.NewRequest(http.MethodGet, "/api/codinglab/status", nil)
	reqEvil.Header.Set("Origin", "https://evil.example")
	recEvil := httptest.NewRecorder()
	handler.ServeHTTP(recEvil, reqEvil)
	if recEvil.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for evil origin, got %d", recEvil.Code)
	}
	if acao := recEvil.Header().Get("Access-Control-Allow-Origin"); acao == "*" {
		t.Fatalf("must not emit wildcard Access-Control-Allow-Origin on /api/codinglab/")
	}

	// 2. Valid loopback request lists challenges.
	reqCh := httptest.NewRequest(http.MethodGet, "/api/codinglab/challenges", nil)
	reqCh.Header.Set("Origin", "http://127.0.0.1:8080")
	recCh := httptest.NewRecorder()
	handler.ServeHTTP(recCh, reqCh)
	if recCh.Code != http.StatusOK {
		t.Fatalf("expected 200 listing challenges, got %d: %s", recCh.Code, recCh.Body.String())
	}
	var challenges []codinglab.Manifest
	if err := json.Unmarshal(recCh.Body.Bytes(), &challenges); err != nil {
		t.Fatal(err)
	}
	if len(challenges) != 1 || challenges[0].ID != "demo" {
		t.Fatalf("unexpected challenges: %+v", challenges)
	}

	// 3. Create session and verify token enforcement.
	body := bytes.NewBufferString(`{"challenge_id":"demo","version":"1.0.0"}`)
	reqCreate := httptest.NewRequest(http.MethodPost, "/api/codinglab/sessions", body)
	reqCreate.Header.Set("Origin", "http://127.0.0.1:8080")
	recCreate := httptest.NewRecorder()
	handler.ServeHTTP(recCreate, reqCreate)
	if recCreate.Code != http.StatusCreated {
		t.Fatalf("expected 201 creating session, got %d: %s", recCreate.Code, recCreate.Body.String())
	}
	var created struct {
		Session codinglab.Session `json:"session"`
		Token   string            `json:"token"`
	}
	if err := json.Unmarshal(recCreate.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if created.Token == "" {
		t.Fatal("expected non-empty session token")
	}

	// Missing token -> 401
	reqNoTok := httptest.NewRequest(http.MethodGet, "/api/codinglab/sessions/"+created.Session.ID+"/tree", nil)
	recNoTok := httptest.NewRecorder()
	handler.ServeHTTP(recNoTok, reqNoTok)
	if recNoTok.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", recNoTok.Code)
	}

	// Wrong token -> 401
	reqBadTok := httptest.NewRequest(http.MethodGet, "/api/codinglab/sessions/"+created.Session.ID+"/tree", nil)
	reqBadTok.Header.Set(codingLabTokenHeader, "wrong-token")
	recBadTok := httptest.NewRecorder()
	handler.ServeHTTP(recBadTok, reqBadTok)
	if recBadTok.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 with bad token, got %d", recBadTok.Code)
	}

	// Valid token + hidden path write -> 403
	reqHidden := httptest.NewRequest(http.MethodPut, "/api/codinglab/sessions/"+created.Session.ID+"/file", bytes.NewBufferString(`{"path":"tests/secret.test.js","content":"x"}`))
	reqHidden.Header.Set(codingLabTokenHeader, created.Token)
	recHidden := httptest.NewRecorder()
	handler.ServeHTTP(recHidden, reqHidden)
	if recHidden.Code != http.StatusForbidden {
		t.Fatalf("expected 403 writing hidden test file, got %d", recHidden.Code)
	}

	// Valid token + normal file write & read -> 200
	reqWrite := httptest.NewRequest(http.MethodPut, "/api/codinglab/sessions/"+created.Session.ID+"/file", bytes.NewBufferString(`{"path":"src/app.js","content":"module.exports = 42;\n"}`))
	reqWrite.Header.Set(codingLabTokenHeader, created.Token)
	recWrite := httptest.NewRecorder()
	handler.ServeHTTP(recWrite, reqWrite)
	if recWrite.Code != http.StatusOK {
		t.Fatalf("expected 200 writing normal file, got %d: %s", recWrite.Code, recWrite.Body.String())
	}

	reqRead := httptest.NewRequest(http.MethodGet, "/api/codinglab/sessions/"+created.Session.ID+"/file?path=src/app.js", nil)
	reqRead.Header.Set(codingLabTokenHeader, created.Token)
	recRead := httptest.NewRecorder()
	handler.ServeHTTP(recRead, reqRead)
	if recRead.Code != http.StatusOK || !bytes.Contains(recRead.Body.Bytes(), []byte("42")) {
		t.Fatalf("unexpected read response: %d %s", recRead.Code, recRead.Body.String())
	}

	// /extend requires session token -> 401 without token
	reqExtNoTok := httptest.NewRequest(http.MethodPost, "/api/codinglab/sessions/"+created.Session.ID+"/extend", bytes.NewBufferString(`{"minutes":5}`))
	recExtNoTok := httptest.NewRecorder()
	handler.ServeHTTP(recExtNoTok, reqExtNoTok)
	if recExtNoTok.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on /extend without token, got %d", recExtNoTok.Code)
	}

	// Read-only history endpoints work without token for finished/non-active sessions.
	reqHist := httptest.NewRequest(http.MethodGet, "/api/codinglab/history", nil)
	reqHist.Header.Set("Origin", "http://127.0.0.1:8080")
	recHist := httptest.NewRecorder()
	handler.ServeHTTP(recHist, reqHist)
	if recHist.Code != http.StatusOK {
		t.Fatalf("expected 200 on /history, got %d: %s", recHist.Code, recHist.Body.String())
	}
	var histList []codinglab.Session
	if err := json.Unmarshal(recHist.Body.Bytes(), &histList); err != nil {
		t.Fatal(err)
	}
	if len(histList) != 1 || histList[0].ID != created.Session.ID {
		t.Fatalf("expected created session in history, got %+v", histList)
	}

	reqDetail := httptest.NewRequest(http.MethodGet, "/api/codinglab/history/"+created.Session.ID, nil)
	reqDetail.Header.Set("Origin", "http://127.0.0.1:8080")
	recDetail := httptest.NewRecorder()
	handler.ServeHTTP(recDetail, reqDetail)
	if recDetail.Code != http.StatusOK {
		t.Fatalf("expected 200 on /history/:id, got %d: %s", recDetail.Code, recDetail.Body.String())
	}
}
