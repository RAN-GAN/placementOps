package interview

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"placement-tracker/internal/models"
)

func TestBuildInterviewPromptEnforcesStrictRules(t *testing.T) {
	p1 := BuildInterviewPrompt(SetupContext{
		Company:       "Acme Corp",
		Role:          "Backend Intern",
		DriveSummary:  "CTC: 15 LPA",
		ResumeSummary: "Built a distributed KV store in Go.",
		CustomContext: "Focus on Go concurrency.",
		UploadedTexts: []UploadedContext{{Name: "notes.md", Content: "Extra project notes."}},
	})

	for _, want := range []string{
		"Acme Corp — Backend Intern",
		"Treat ONLY the setup context, candidate resume, pasted text, and uploaded content provided below",
		"NEVER search, list, glob, grep, browse, read, or inspect arbitrary files or directories on disk",
		"Authorized Exact File Paths: NONE",
		"2 to 4 sentences per turn",
		"ONE focused question at a time",
		"3 CONSECUTIVE questions",
		"[END_INTERVIEW]",
		"talk about anything you want",
		"CTC: 15 LPA",
		"Built a distributed KV store in Go.",
		"Focus on Go concurrency.",
		"Extra project notes.",
	} {
		if !strings.Contains(p1, want) {
			t.Fatalf("expected prompt to contain %q\nprompt:\n%s", want, p1)
		}
	}

	p2 := BuildInterviewPrompt(SetupContext{
		AuthorizedPaths: []string{"authorized/1_resume.pdf"},
	})
	if !strings.Contains(p2, "authorized/1_resume.pdf") || strings.Contains(p2, "Authorized Exact File Paths: NONE") {
		t.Fatalf("expected explicit authorized path in prompt, got:\n%s", p2)
	}
}

func TestFilterInterviewEnvStripsPlacementVars(t *testing.T) {
	base := []string{
		"HOME=/home/tester",
		"PATH=/usr/bin",
		"PULSE_SERVER=unix:/run/user/1000/pulse/native",
		"PLACEMENT_API_URL=http://127.0.0.1:8080",
		"PLACEMENT_DATA_DIR=/home/tester/placement-tracker",
	}
	extra := []string{
		"PLACEMENT_AGENT_MODE=cold",
		"PATH=/custom/bin:/usr/bin",
	}

	out := filterInterviewEnv(base, extra)
	joined := strings.Join(out, "\n")
	if strings.Contains(joined, "PLACEMENT_") {
		t.Fatalf("expected PLACEMENT_* variables to be stripped, got:\n%s", joined)
	}
	if !strings.Contains(joined, "PATH=/custom/bin:/usr/bin") {
		t.Fatalf("expected PATH override to apply, got:\n%s", joined)
	}
	if !strings.Contains(joined, "PULSE_SERVER=unix:/run/user/1000/pulse/native") {
		t.Fatalf("expected audio env var to be preserved, got:\n%s", joined)
	}
	if !strings.Contains(joined, "TERM=xterm-256color") {
		t.Fatalf("expected TERM=xterm-256color, got:\n%s", joined)
	}
}

func TestOutputAnalyzerDetectsAuthVoiceTranscriptAndAgentEnd(t *testing.T) {
	a := &outputAnalyzer{}

	// Transient startup banner must NOT emit auth_required or readyToTriggerVoice.
	evs, trust, endReq := a.feed([]byte("Welcome to the Antigravity CLI. You are currently not signed in.\nSigning in...\nSelect login method:\n> 1. Continue with Google\n"))
	if len(evs) != 0 || trust || endReq || a.readyToTriggerVoice() {
		t.Fatalf("expected transient startup screen to stay pending, got evs=%+v trust=%v end=%v ready=%v", evs, trust, endReq, a.readyToTriggerVoice())
	}

	// Workspace trust prompt should request trust confirmation.
	evs, trust, _ = a.feed([]byte("Accessing workspace:\nDo you trust the contents of this project?\n> Yes, I trust this folder\n"))
	if !trust || len(evs) != 0 {
		t.Fatalf("expected trust confirmation request without errors, got evs=%+v trust=%v", evs, trust)
	}

	// Generating state should defer /voice live trigger until prompt settles.
	_, _, _ = a.feed([]byte("Generating...\nesc to cancel\n"))
	if a.readyToTriggerVoice() {
		t.Fatalf("expected readyToTriggerVoice=false while generating")
	}

	_, _, _ = a.feed([]byte("Auto mode: edits & safe commands auto-approved\nREADY\n? for shortcuts\n"))
	if !a.readyToTriggerVoice() {
		t.Fatalf("expected readyToTriggerVoice=true after prompt idle")
	}

	// Echoing `/voice live` command alone must NOT emit StateVoiceLive.
	evs, _, _ = a.feed([]byte("> /voice live\r\nStarted voice chat\r\n"))
	for _, ev := range evs {
		if ev.State == StateVoiceLive {
			t.Fatalf("echoed command should not emit StateVoiceLive early: %+v", ev)
		}
	}

	// Real listening indicator triggers StateVoiceLive + system start transcript turn.
	evs, _, _ = a.feed([]byte("● Live 00:00 · listening · f6 mute · f7 hang up\r\n"))
	sawVoiceLive := false
	sawStartTurn := false
	for _, ev := range evs {
		if ev.State == StateVoiceLive {
			sawVoiceLive = true
		}
		if ev.Type == "transcript" && ev.Turn != nil && ev.Turn.Speaker == "system" {
			sawStartTurn = true
		}
	}
	if !sawVoiceLive || !sawStartTurn {
		t.Fatalf("expected StateVoiceLive and system start turn, got %+v", evs)
	}

	// Transcript lines separate candidate (> ...) vs interviewer and strip [END_INTERVIEW].
	evs, _, endReq = a.feed([]byte("? for shortcuts\r\n> No.\r\nWe will conclude the interview here.\r\n[END_INTERVIEW]\r\n"))
	if !endReq {
		t.Fatalf("expected endRequested=true when [END_INTERVIEW] appears")
	}
	var sawCand, sawInt bool
	for _, ev := range evs {
		if ev.Type == "transcript" && ev.Turn != nil {
			if ev.Turn.Speaker == "candidate" && ev.Turn.Text == "No." {
				sawCand = true
			}
			if ev.Turn.Speaker == "interviewer" && strings.Contains(ev.Turn.Text, "conclude the interview") && !strings.Contains(ev.Turn.Text, endInterviewMarker) {
				sawInt = true
			}
		}
	}
	if !sawCand || !sawInt {
		t.Fatalf("expected clean candidate and interviewer turns without marker, got %+v", evs)
	}

	// Simulate Ink alt-screen CSI redraws with bottom status bar timer updates,
	// "speaki" status fragments, and slash-command dropdown noise: must NOT
	// duplicate turns or leak timer digits/slash menus into transcript.
	redraw := "\x1b[?1049h\x1b[2J\x1b[1;1H> Hello.\r\nWelcome to your mock interview.\r\n> No, sorry.\r\nNo problem, moving on.\r\n" +
		"────────────────────────────────────────\r\n> \r\n────────────────────────────────────────\r\n" +
		"● Live 00:12 · speaking · f6 mute · f7 hang up\r\n" +
		"/resume        Browse past conversations\r\n↓ 79 more\r\n" +
		"\x1b[8;12H13\x1b[8;17Hspeaki"
	evsRedraw, _, _ := a.feed([]byte(redraw))
	for _, ev := range evsRedraw {
		if ev.Type == "transcript" && ev.Turn != nil {
			if strings.Contains(ev.Turn.Text, "13") || strings.Contains(ev.Turn.Text, "speaki") ||
				strings.Contains(ev.Turn.Text, "/resume") || strings.Contains(ev.Turn.Text, "79 more") {
				t.Fatalf("TUI chrome/timer leaked into transcript turn: %+v", ev.Turn)
			}
		}
	}
	// Re-feeding exact same redraw must emit zero new transcript turns.
	evsDup, _, _ := a.feed([]byte(redraw))
	for _, ev := range evsDup {
		if ev.Type == "transcript" {
			t.Fatalf("expected zero duplicate transcript turns on identical redraw, got %+v", ev.Turn)
		}
	}

	evs, _, _ = a.feed([]byte("\x1b[33mAuthentication required: please run `agy login` with your Google account.\x1b[0m\n"))
	if len(evs) == 0 || evs[0].State != StateAuthRequired {
		t.Fatalf("expected auth_required status, got %+v", evs)
	}

	evs, _, _ = a.feed([]byte("Error status 429: Resource exhausted (quota exceeded)\n"))
	if len(evs) == 0 || evs[0].Code != "quota_warning" {
		t.Fatalf("expected quota_warning event, got %+v", evs)
	}
}

func TestStartupPromptWithEndMarkerAndResumeDoesNotLeakOrAutoEnd(t *testing.T) {
	a := newOutputAnalyzer()

	startup := "\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"▀▀▀▀▀▀ pradeepchandranm@gmail.com /tmp/placement-mock-interview-123\r\n" +
		"> You are conducting a STRICT, structured live spoken mock placement interview.\r\n" +
		"Output the exact marker [END_INTERVIEW] on its own line.\r\n" +
		"[Candidate Resume]\r\n" +
		"#set page(paper: \"a4\")\r\n" +
		"[Candidate Profile Summary]\r\n" +
		"{\"name\": \"Pradeep\"}\r\n" +
		"READY\r\n" +
		"> /voice live\r\n" +
		"  ⎿  🎤 Started voice chat\r\n" +
		"     Talk to the agent; typed prompts still work.\r\n" +
		"● Live 00:00 · listening · f6 mute · f7 hang up\r\n"

	evs, _, endReq := a.feed([]byte(startup))
	if endReq {
		t.Fatalf("prompt [END_INTERVIEW] must NOT trigger endRequested!")
	}
	for _, ev := range evs {
		if ev.Type == "transcript" && ev.Turn != nil && ev.Turn.Speaker != "system" {
			t.Fatalf("startup prompt/resume leaked into transcript: %+v", ev.Turn)
		}
	}

	evs2, _, endReq2 := a.feed([]byte("\x1b[20;1H> Hello.\r\nWelcome! Tell me about your Go project.\r\n"))
	if endReq2 {
		t.Fatalf("unexpected endRequested on first greeting")
	}
	var gotCand, gotInt bool
	for _, ev := range evs2 {
		if ev.Type == "transcript" && ev.Turn != nil {
			if ev.Turn.Speaker == "candidate" && ev.Turn.Text == "Hello." {
				gotCand = true
			}
			if ev.Turn.Speaker == "interviewer" && strings.Contains(ev.Turn.Text, "Tell me about your Go project.") {
				gotInt = true
			}
		}
	}
	if !gotCand || !gotInt {
		t.Fatalf("expected clean live turns after startup anchor, got %+v", evs2)
	}
}

func TestPTYSessionLifecycleAndCleanTeardown(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("PTY lifecycle test requires POSIX")
	}

	tmp := t.TempDir()
	fakeAgy := filepath.Join(tmp, "fake-agy")
	script := `#!/bin/sh
printf "PWD=%s\n" "$(pwd)"
printf "API=%s\n" "${PLACEMENT_API_URL:-unset}"
printf "Type a message\n"
while IFS= read -r line; do
  line=$(printf "%s" "$line" | tr -d '\r')
  case "$line" in
    "/voice live")
      printf "Gemini Live voice mode active\n"
      ;;
    "/voice stop")
      printf "VOICE_MODE_STOPPED\n"
      exit 0
      ;;
    "Hello, I am ready."|"Follow GEMINI.md strictly"*|"Please start the interview."|"Hello, let's begin."|"Start the interview now"*)
      printf "GOT_START_SIGNAL\n"
      ;;
    NOTE:*)
      printf "GOT_%s\n" "$line"
      ;;
  esac
done
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}

	t.Setenv("PLACEMENT_API_URL", "http://127.0.0.1:9999")
	t.Setenv("PLACEMENT_DATA_DIR", "/should/not/leak")

	mgr := NewManager(ManagerConfig{
		Binary:                fakeAgy,
		VoiceTriggerDelay:     80 * time.Millisecond,
		VoiceStartSignalDelay: 50 * time.Millisecond,
		EnableAutoStartSignal: true,
		StopVoiceGrace:        1500 * time.Millisecond,
		StopExitGrace:         300 * time.Millisecond,
		KillGrace:             300 * time.Millisecond,
	})
	defer mgr.Close()

	authSrc := filepath.Join(tmp, "notes.txt")
	if err := os.WriteFile(authSrc, []byte("authorized file content"), 0o600); err != nil {
		t.Fatalf("write auth file: %v", err)
	}

	sess, err := mgr.Start(context.Background(), SetupContext{
		Company:       "TestCo",
		Role:          "SWE",
		CustomContext: "Ask about distributed locks.",
	}, []StagedFile{{DisplayName: "notes.txt", SourcePath: authSrc}}, nil)
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}

	sessionDir := sess.SessionDir()
	repoCwd, _ := os.Getwd()
	if sessionDir == "" || sessionDir == repoCwd {
		t.Fatalf("expected isolated session directory, got %q", sessionDir)
	}
	stagedCopy := filepath.Join(sessionDir, "authorized", "1_notes.txt")
	if _, err := os.Stat(stagedCopy); err != nil {
		t.Fatalf("expected staged authorized file at %q: %v", stagedCopy, err)
	}
	geminiPath := filepath.Join(sessionDir, "GEMINI.md")
	geminiData, err := os.ReadFile(geminiPath)
	if err != nil {
		t.Fatalf("expected staged GEMINI.md at %q: %v", geminiPath, err)
	}
	if !strings.Contains(string(geminiData), "TestCo") || !strings.Contains(string(geminiData), "Ask about distributed locks.") {
		t.Fatalf("expected setup context in GEMINI.md, got:\n%s", string(geminiData))
	}

	replay, ch, unsub := sess.Subscribe()
	defer unsub()

	var decoded strings.Builder
	sawVoiceLive := false
	consume := func(ev Event) {
		if ev.Type == "output" && ev.DataB64 != "" {
			if raw, err := base64.StdEncoding.DecodeString(ev.DataB64); err == nil {
				decoded.Write(raw)
			}
		}
		if ev.State == StateVoiceLive {
			sawVoiceLive = true
		}
	}
	for _, ev := range replay {
		consume(ev)
	}

	waitFor := func(cond func() bool, msg string) {
		t.Helper()
		deadline := time.After(4 * time.Second)
		for !cond() {
			select {
			case ev, ok := <-ch:
				if !ok {
					t.Fatalf("channel closed while waiting for %s; output:\n%s", msg, decoded.String())
				}
				consume(ev)
			case <-deadline:
				t.Fatalf("timed out waiting for %s; output:\n%s", msg, decoded.String())
			}
		}
	}

	waitFor(func() bool { return sawVoiceLive }, "voice_live state")
	waitFor(func() bool { return strings.Contains(decoded.String(), "GOT_START_SIGNAL") }, "auto start signal")

	if !strings.Contains(decoded.String(), "API=unset") {
		t.Fatalf("expected PLACEMENT_API_URL to be unset in PTY env, got:\n%s", decoded.String())
	}
	if !strings.Contains(decoded.String(), "PWD="+sessionDir) {
		t.Fatalf("expected PWD=%s, got:\n%s", sessionDir, decoded.String())
	}

	if err := sess.SendNote("NOTE: probe concurrency"); err != nil {
		t.Fatalf("SendNote failed: %v", err)
	}
	waitFor(func() bool { return strings.Contains(decoded.String(), "GOT_NOTE: probe concurrency") }, "note echo")

	if err := sess.Stop(); err != nil {
		t.Fatalf("Stop failed: %v", err)
	}
	for ev := range ch {
		consume(ev)
	}

	if !sess.IsEnded() || sess.State() != StateStopped {
		t.Fatalf("expected ended stopped session, got ended=%v state=%s", sess.IsEnded(), sess.State())
	}
	if !strings.Contains(decoded.String(), "VOICE_MODE_STOPPED") {
		t.Fatalf("expected /voice stop output, got:\n%s", decoded.String())
	}
	if _, err := os.Stat(sessionDir); !os.IsNotExist(err) {
		t.Fatalf("expected isolated sessionDir %q to be removed on stop, stat err=%v", sessionDir, err)
	}

	turns, _ := sess.TranscriptSnapshot()
	foundNoteTurn := false
	for _, tr := range turns {
		if tr.Speaker == "candidate" && strings.Contains(tr.Text, "NOTE: probe concurrency") {
			foundNoteTurn = true
		}
	}
	if !foundNoteTurn {
		t.Fatalf("expected SendNote to be recorded in TranscriptSnapshot, got %+v", turns)
	}
}

func TestPTYAgentInitiatedEnd(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("PTY test requires POSIX")
	}

	tmp := t.TempDir()
	fakeAgy := filepath.Join(tmp, "fake-agy-end")
	script := `#!/bin/sh
printf "Type a message\n"
while IFS= read -r line; do
  line=$(printf "%s" "$line" | tr -d '\r')
  case "$line" in
    "/voice live")
      printf "● Live 00:00 · listening · f6 mute\n"
      printf "Interviewer: Thanks, we will wrap up here.\n"
      printf "[END_INTERVIEW]\n"
      ;;
    "/voice stop")
      printf "Stopped voice chat\n"
      exit 0
      ;;
  esac
done
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}

	mgr := NewManager(ManagerConfig{
		Binary:            fakeAgy,
		VoiceTriggerDelay: 50 * time.Millisecond,
		AgentEndGrace:     100 * time.Millisecond,
		StopVoiceGrace:    1500 * time.Millisecond,
		StopExitGrace:     200 * time.Millisecond,
		KillGrace:         200 * time.Millisecond,
	})
	defer mgr.Close()

	endedCh := make(chan string, 1)
	sess, err := mgr.Start(context.Background(), SetupContext{Company: "EndTest"}, nil, func(s *Session) {
		endedCh <- s.EndReason()
	})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}

	select {
	case reason := <-endedCh:
		if reason != "agent_ended" {
			t.Fatalf("expected end reason agent_ended, got %q", reason)
		}
	case <-time.After(4 * time.Second):
		t.Fatalf("timed out waiting for agent_ended auto-stop; state=%s", sess.State())
	}
}

func TestTranscriptDedupsTTSEchoThinkingAndSlashMenuNoise(t *testing.T) {
	a := newOutputAnalyzer()
	a.transcript.setExpectingAutoStart(true)
	_, _, _ = a.feed([]byte("> /voice live\r\n  ⎿  🎤 Started voice chat\r\n● Live 00:00 · listening · f6 mute · f7 hang up\r\n"))

	// Frame 1: partial auto-start prefix must not commit as a candidate turn.
	evsPre, _, _ := a.feed([]byte("\x1b[?1049h\x1b[2J\x1b[1;1H> Hello, I am rea\r\n"))
	for _, ev := range evsPre {
		if ev.Type == "transcript" && ev.Turn != nil && ev.Turn.Speaker == "candidate" {
			t.Fatalf("partial auto-start leaked as candidate turn: %+v", ev.Turn)
		}
	}

	// Real-world capture from agy /voice live: auto-start prompt + pre-tool intro + Main Agent + TTS echo
	// + thinking indicator + slash dropdown overlap + multi-space STT update.
	stream := "\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"> Please start the interview.\r\n" +
		"> Hello, let's begi\r\n" +
		"> Start the interview now and ask your first questio\r\n" +
		"I'm glad to have you here, so let's dive right into your technical background. Looking at your experience with distributed systems and the self-hosted SMS gateway, could you walk me through the architectural challenges you faced while ensuring secure multi-device routing?\r\n" +
		"Targeting a six-question interview arc bridging technical depth and behavioral assessment for an enginee...\r\n" +
		"Hello Pradeep, welcome to your technical and behavioral mock interview. Today we'll discuss your systems engineering projects, internship experience, and a few behavioral scenarios over five to seven questions. To start, in your Rendis project you built a concurrent RESP-compatible store in Go using sync.RWMutex with both lazy and active key expiry—how did you coordinate lock contention and avoid blocking client requests during active expiry sweeps and RDB snapshots?\r\n" +
		"Hello Pradeep, welcome to your technical and behavioral mock interview. Today we will discuss your systems engineering projects, internship experience, and a few behavioral scenarios over five to seven questions. To start, in your Rendis project you built a concurrent RESP compatible store in Go using RWMutex with both lazy and active key expiry. How did you coordinate lock contention and avoid blocking client requests during active expiry sweeps and RDB snapshots?\r\n" +
		"Audio translation reveals background Tamil chatter rather than a substantive answer to the technical ... 1s\r\n" +
		"/resumerequests during active Browse and resume past conversations\r\n" +
		"────────────────────────────────────────> sorry    can you explain simpler\r\n"
	_, _, _ = a.feed([]byte(stream))

	// Update candidate STT with normal single spacing (must update existing turn, not duplicate).
	_, _, _ = a.feed([]byte("\x1b[2J\x1b[1;1H" +
		"Hello Pradeep, welcome to your technical and behavioral mock interview. Today we'll discuss your systems engineering projects, internship experience, and a few behavioral scenarios over five to seven questions. To start, in your Rendis project you built a concurrent RESP-compatible store in Go using sync.RWMutex with both lazy and active key expiry—how did you coordinate lock contention and avoid blocking client requests during active expiry sweeps and RDB snapshots?\r\n" +
		"> sorry can you explain simpler\r\n"))

	turns, _ := a.transcript.snapshot()
	var intTurns, candTurns []string
	for _, tr := range turns {
		switch tr.Speaker {
		case "interviewer":
			intTurns = append(intTurns, tr.Text)
		case "candidate":
			candTurns = append(candTurns, tr.Text)
		}
	}

	if len(intTurns) != 1 {
		t.Fatalf("expected 1 deduplicated interviewer turn, got %d: %#v", len(intTurns), intTurns)
	}
	if strings.Contains(intTurns[0], "SMS gateway") {
		t.Fatalf("expected preliminary placeholder question to be superseded, got: %q", intTurns[0])
	}
	if strings.Count(intTurns[0], "Hello Pradeep, welcome") != 1 {
		t.Fatalf("expected TTS echo to be stripped, got: %q", intTurns[0])
	}
	for _, noise := range []string{"Targeting a six-question", "Audio translation reveals", "/resumerequests", "Browse and resume"} {
		if strings.Contains(intTurns[0], noise) {
			t.Fatalf("expected TUI noise %q to be filtered, got: %q", noise, intTurns[0])
		}
	}
	if len(candTurns) != 1 || candTurns[0] != "sorry can you explain simpler" {
		t.Fatalf("expected 1 aligned candidate turn without leaked start signals, got %#v", candTurns)
	}

	// Verify "thanks for joining today's ... interview" also supersedes a preliminary Raft filler.
	a2 := newOutputAnalyzer()
	_, _, _ = a2.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))
	_, _, _ = a2.feed([]byte("\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"I see your request to begin,so let's dive into your technical background. Looking at your resume, you built a custom RESP compatible in memory cache in Go with a Raft consensus engine. Could you walk me through the architectural challenges you faced ensuring linearizability across the cluster during network partitions?\r\n" +
		"Hello Pradeep, thanks for joining today's technical and behavioral interview. Looking at your Rendis project in Go, you implemented a concurrent TCP server with lazy and active key expiry along with RDB snapshots. How did you handle concurrency control without stalling active client reads and writes?\r\n"))
	turns2, _ := a2.transcript.snapshot()
	var int2 []string
	for _, tr := range turns2 {
		if tr.Speaker == "interviewer" {
			int2 = append(int2, tr.Text)
		}
	}
	if len(int2) != 1 || strings.Contains(int2[0], "Raft") || !strings.Contains(int2[0], "Rendis") {
		t.Fatalf("expected formal thanks-for-joining welcome to supersede Raft filler, got %#v", int2)
	}

	// Verify streaming half-word cut ("behavioral in" -> "behavioral interview. Let's start with your Rendis...")
	// updates in place as a single turn instead of splitting into two interviewer bubbles.
	a3 := newOutputAnalyzer()
	_, _, _ = a3.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))
	_, _, _ = a3.feed([]byte("\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"I'll review your background to kick off our technical discussion. Could you walk me through how you managed cache invalidation and ensured data consistency for students checking their scores?\r\n" +
		"Hello Pradeep, thanks for joining today's technical and behavioral in\r\n"))
	_, _, _ = a3.feed([]byte("\x1b[2J\x1b[1;1H" +
		"I'll review your background to kick off our technical discussion. Could you walk me through how you managed cache invalidation and ensured data consistency for students checking their scores?\r\n" +
		"Hello Pradeep, thanks for joining today's technical and behavioral interview. Let's start with your Rendis project, where you built a RESP-compatible key-value store in Go. How did you structure concurrency for request handling and key expiry?\r\n"))
	turns3, _ := a3.transcript.snapshot()
	var int3 []string
	for _, tr := range turns3 {
		if tr.Speaker == "interviewer" {
			int3 = append(int3, tr.Text)
		}
	}
	if len(int3) != 1 || strings.Contains(int3[0], "cache invalidation") || !strings.Contains(int3[0], "Rendis project") {
		t.Fatalf("expected streaming half-word welcome to collapse into 1 clean Rendis intro, got %#v", int3)
	}

	// Verify [Note] turn + screen echo + superseded intro + 3-word TTS echo tail collapses
	// cleanly to 1 "[Note] hello" candidate turn and 1 clean interviewer turn.
	a4 := newOutputAnalyzer()
	_, _, _ = a4.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))
	a4.transcript.appendExplicit(models.InterviewTurn{Speaker: "candidate", Text: "[Note] hello"})
	_, _, _ = a4.feed([]byte("\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"> hello\r\n" +
		"Hello, I see you've joined, so let's get started with your technical background. Could you walk me through how you optimized the High-Throughput Exam Result Portal?\r\n"))
	_, _, _ = a4.feed([]byte("\x1b[2J\x1b[1;1H" +
		"> hello\r\n" +
		"Hello, I see you've joined, so let's get started with your technical background. Could you walk me through how you optimized the High-Throughput Exam Result Portal?\r\n" +
		"Hello Pradeep, welcome to your mock placement interview. Starting with your Rendis project, how did you design the locking mechanisms? Hello Pradeep, welcome\r\n"))
	turns4, _ := a4.transcript.snapshot()
	var cand4, int4 []string
	for _, tr := range turns4 {
		switch tr.Speaker {
		case "candidate":
			cand4 = append(cand4, tr.Text)
		case "interviewer":
			int4 = append(int4, tr.Text)
		}
	}
	if len(cand4) != 1 || cand4[0] != "[Note] hello" {
		t.Fatalf("expected 1 preserved [Note] hello turn without duplicate echo, got %#v", cand4)
	}
	if len(int4) != 1 || strings.Contains(int4[0], "Exam Result Portal") || strings.HasSuffix(int4[0], "Hello Pradeep, welcome") {
		t.Fatalf("expected 1 clean Rendis turn without Exam Result Portal or 3-word echo tail, got %#v", int4)
	}
}

func TestTranscriptMultilineCandidateNarrationStripAndFragmentDedup(t *testing.T) {
	a := newOutputAnalyzer()
	_, _, _ = a.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))

	// Candidate answer spans multiple Ink word-wrapped lines near cols=120 without repeating `> `,
	// followed by Gemini Live pre-tool narration + Working... + fragmented copy + full copy.
	screen := "\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"> So, active expiry works by checking a particular key and if it has already been expired, we return empty, that is\r\n" +
		"we denote that the key does not exist. And to accommodate lazy key expiry, we just loop through all keys in memory\r\n" +
		"and delete expired keys alone. That's it.\r\n" +
		"To handle high concurrency, I'll analyze how your looping mechanism avoids blocking read and write operations.\r\n" +
		"To evaluate your concurrency handling, I'll look deeper into your mutex strategy during active expiry.\r\n" +
		"To assess the potential impact,I'll examine the specific error modes and player-facing consequences.\r\n" +
		"I'll review the caption pipeline config to identify potential deployment risks.\r\n" +
		"I see your message and am ready to get started.\r\n" +
		"Working...\r\n" +
		"dropping p99 correction for a subset of students without causing a latency spike or serving stale data?\r\n" +
		"You pre rendered 100 000 student pages in memory to remove PostgreSQL from the hot path, dropping p99 latency from 2 56 seconds to 250 milliseconds. How does your architecture handle a last minute mark correction for a subset of students without causing a latency spike or serving stale data?\r\n"

	_, _, _ = a.feed([]byte(screen))
	turns, _ := a.transcript.snapshot()

	var cands, ints []string
	for _, tr := range turns {
		switch tr.Speaker {
		case "candidate":
			cands = append(cands, tr.Text)
		case "interviewer":
			ints = append(ints, tr.Text)
		}
	}

	if len(cands) != 1 {
		t.Fatalf("expected 1 combined multi-line candidate turn, got %d: %#v", len(cands), cands)
	}
	for _, piece := range []string{"we return empty", "we denote that the key does not exist", "That's it."} {
		if !strings.Contains(cands[0], piece) {
			t.Fatalf("expected candidate continuation %q inside candidate turn, got %q", piece, cands[0])
		}
	}
	if strings.Contains(cands[0], "I'll analyze") {
		t.Fatalf("expected interviewer narration not to bleed into candidate turn, got %q", cands[0])
	}

	if len(ints) != 1 {
		t.Fatalf("expected 1 clean interviewer turn, got %d: %#v", len(ints), ints)
	}
	if strings.Contains(ints[0], "I'll analyze") ||
		strings.Contains(ints[0], "I'll look deeper") ||
		strings.Contains(ints[0], "I'll examine") ||
		strings.Contains(ints[0], "I'll review") ||
		strings.Contains(ints[0], "I see your message") {
		t.Fatalf("expected pre-tool narration and assistant filler to be stripped, got %q", ints[0])
	}
	if strings.HasPrefix(ints[0], "dropping p99 correction") {
		t.Fatalf("expected clipped fragment to be pruned in favor of full sentences, got %q", ints[0])
	}
	if !strings.Contains(ints[0], "You pre rendered 100 000 student pages") {
		t.Fatalf("expected full interviewer turn preserved, got %q", ints[0])
	}

	// Space-glued TTS echo ("builta", "Goachieving", "concurrentreads") must also be deduped.
	aGlued := newOutputAnalyzer()
	_, _, _ = aGlued.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))
	gluedScreen := "\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"Hello Pradeep, welcome to your placement interview. To start, in your Rendis project you built a concurrent RESP-compatible key-value store in Go achieving around 250K ops/sec over raw TCP—how did you handle concurrent reads and writes across goroutines, and what locking or contention trade-offs did you run into?\r\n" +
		"Hello Pradeep, welcome to your placement interview. To start,in your Rendis project you builta concurrent RESP- compatiblekey-valuestore in Goachieving around250Kops/sec overraw TCP—howdid you handle concurrentreads and writes acrossgoroutines, and whatlocking or contentiontrade-offs didyou run into?\r\n"
	_, _, _ = aGlued.feed([]byte(gluedScreen))
	gluedTurns, _ := aGlued.transcript.snapshot()
	var gluedInts []string
	for _, tr := range gluedTurns {
		if tr.Speaker == "interviewer" {
			gluedInts = append(gluedInts, tr.Text)
		}
	}
	if len(gluedInts) != 1 || strings.Contains(gluedInts[0], "Goachieving") || strings.Contains(gluedInts[0], "builta") {
		t.Fatalf("expected space-glued TTS echo to be suppressed, got %#v", gluedInts)
	}
}

func TestVTScreenCSIEditAndCombiningRunes(t *testing.T) {
	v := newVTScreen(10, 40)
	// Write "picked it up?" then CR and overwrite with "data" + ECH (5 chars) so no "p" remains.
	v.feed([]byte("picked it up?\rdata\x1b[9X"))
	// Line 2: Tamil text with ZWSP + combining vowel signs must keep column alignment intact.
	v.feed([]byte("\r\nந\u200bான் இத\u200bைச்"))
	lines := v.lines()
	if len(lines) < 2 {
		t.Fatalf("expected 2 lines, got %#v", lines)
	}
	if lines[0] != "data" {
		t.Fatalf("expected ECH to clear stale characters leaving %q, got %q", "data", lines[0])
	}
	if strings.Contains(lines[1], "\u200b") || !strings.Contains(lines[1], "நான்") {
		t.Fatalf("expected combining marks intact without ZWSP corruption, got %q", lines[1])
	}
}

func TestCheckAvailabilityKeyringFallbackWhenStatusExitsNonZero(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX script check")
	}

	tmp := t.TempDir()
	fakeAgy := filepath.Join(tmp, "fake-agy")
	script := `#!/bin/sh
case "$*" in
  *--version*) printf "1.5.30\n"; exit 0 ;;
  *"login --status"*) printf "Error: not signed in; run 'agy login' to sign in\n"; exit 1 ;;
esac
exit 0
`
	if err := os.WriteFile(fakeAgy, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake agy: %v", err)
	}

	emptyHome := filepath.Join(tmp, "empty-home")
	_ = os.MkdirAll(emptyHome, 0o700)
	t.Setenv("HOME", emptyHome)
	t.Setenv("XDG_RUNTIME_DIR", "")
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", "")

	mgr := NewManager(ManagerConfig{Binary: fakeAgy})
	avNoAuth := mgr.CheckAvailability(context.Background(), true)
	if avNoAuth.Authenticated || avNoAuth.AuthMode != "sign_in_required" {
		t.Fatalf("expected sign_in_required when neither CLI login nor desktop state exists, got %+v", avNoAuth)
	}

	// Simulate desktop Antigravity installation state alongside `agy login --status` exit 1.
	if err := os.MkdirAll(filepath.Join(emptyHome, ".gemini", "antigravity-cli"), 0o700); err != nil {
		t.Fatalf("mkdir antigravity-cli: %v", err)
	}
	if err := os.WriteFile(filepath.Join(emptyHome, ".gemini", "antigravity-cli", "installation_id"), []byte("id"), 0o600); err != nil {
		t.Fatalf("write installation_id: %v", err)
	}
	avDesktop := mgr.CheckAvailability(context.Background(), true)
	if !avDesktop.Authenticated || avDesktop.AuthMode != "keyring_auto" {
		t.Fatalf("expected keyring_auto authenticated fallback, got %+v", avDesktop)
	}
}

func TestBuildInterviewPromptFocusPlaybooksAndTurnState(t *testing.T) {
	dsa := BuildInterviewPrompt(SetupContext{InterviewFocus: "DSA / Problem Solving", Mode: "text"})
	if !strings.Contains(dsa, "progressive coding/algorithmic problems") || !strings.Contains(dsa, "[Candidate Code / Scratchpad]") {
		t.Fatalf("expected DSA playbook in prompt:\n%s", dsa)
	}
	sd := BuildInterviewPrompt(SetupContext{InterviewFocus: "System Design & Architecture"})
	if !strings.Contains(sd, "Bottleneck deep-dive") && !strings.Contains(sd, "Bottleneck deep-dive (caching") {
		t.Fatalf("expected System Design playbook in prompt:\n%s", sd)
	}
	if len(FocusRubricCriteria("DSA / Problem Solving")) != 4 || FocusRubricCriteria("HR / Behavioral")[0] != "STAR Structure & Specificity" {
		t.Fatalf("unexpected FocusRubricCriteria output")
	}

	a := &outputAnalyzer{}
	_, _, _ = a.feed([]byte("Auto mode\nREADY\n? for shortcuts\n● Live 00:00 · listening · f6 mute\n"))
	evs, _, _ := a.feed([]byte("Thinking...\n"))
	sawThinking := false
	for _, ev := range evs {
		if ev.TurnState == "thinking" {
			sawThinking = true
		}
	}
	if !sawThinking {
		t.Fatalf("expected turn_state=thinking event, got %+v", evs)
	}
	evs2, _, _ := a.feed([]byte("● Tell me about a tricky concurrency bug you fixed.\n"))
	sawSpeaking := false
	for _, ev := range evs2 {
		if ev.TurnState == "speaking" {
			sawSpeaking = true
		}
	}
	if !sawSpeaking {
		t.Fatalf("expected turn_state=speaking event, got %+v", evs2)
	}
}

func TestReconcileDialogDoesNotReplayHistoryOnScrollbackOrVanishedTurn(t *testing.T) {
	p := newTranscriptParser()
	p.setActive(true)

	hey := models.InterviewTurn{Speaker: "interviewer", Text: "Hey Pradeep, glad I caught you before you wrap up for the evening."}
	add1 := models.InterviewTurn{Speaker: "candidate", Text: "Adding a new feature before tomorrow."}
	sorry := models.InterviewTurn{Speaker: "interviewer", Text: "Sorry Pradeep, you cut off right after before tomorrow. Can you give me the full picture?"}
	add2 := models.InterviewTurn{Speaker: "candidate", Text: "Adding a new feature before tomorrow. demo might press the team."}
	vanish := models.InterviewTurn{Speaker: "interviewer", Text: "To protect the team from pressure,"}
	nextCand := models.InterviewTurn{Speaker: "candidate", Text: "We can keep a manual workaround tonight and slot the feature next sprint."}
	hearFull := models.InterviewTurn{Speaker: "interviewer", Text: "I hear you on the workload, Pradeep. Let's propose that workaround to ops."}
	hearShort := models.InterviewTurn{Speaker: "interviewer", Text: "I hear you on the worklo"}

	// Frame 1: initial conversation.
	p.reconcileDialog([]models.InterviewTurn{hey, add1, sorry}, false)

	// Frame 2: scrollback + redraw causes [hey, add1, sorry] to appear twice in parsed before new turns.
	p.reconcileDialog([]models.InterviewTurn{hey, add1, sorry, hey, add1, sorry, add2, vanish}, false)

	// Frame 3: intermediate turn "vanish" disappears when next turns arrive.
	p.reconcileDialog([]models.InterviewTurn{hey, add1, sorry, add2, nextCand, hearFull}, false)

	// Frame 4: trailing interviewer turn arrives clipped on screen.
	p.reconcileDialog([]models.InterviewTurn{hey, add1, sorry, add2, nextCand, hearShort}, false)

	turns, _ := p.snapshot()
	var heyCount int
	for _, tr := range turns {
		if strings.HasPrefix(tr.Text, "Hey Pradeep") {
			heyCount++
		}
	}
	if heyCount != 1 {
		t.Fatalf("expected Hey Pradeep exactly once without history replay, got %d in %+v", heyCount, turns)
	}
	if len(turns) != 7 {
		t.Fatalf("expected 7 turns (including vanished interim turn), got %d: %+v", len(turns), turns)
	}
	if turns[6].Text != hearFull.Text {
		t.Fatalf("expected full hearFull text preserved instead of clipped %q, got %q", hearShort.Text, turns[6].Text)
	}

	if !isVoiceNarrationSentence("I see your message and am ready") {
		t.Fatalf("expected partial assistant meta line to be filtered")
	}
}

func TestOutputAnalyzerDetectsVoiceMuteStatus(t *testing.T) {
	a := newOutputAnalyzer()
	evs, _, _ := a.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute · f7 hang up\r\n"))
	var mutedEvs []bool
	for _, ev := range evs {
		if ev.Muted != nil {
			mutedEvs = append(mutedEvs, *ev.Muted)
		}
	}
	if len(mutedEvs) != 1 || mutedEvs[0] {
		t.Fatalf("expected initial unmuted event [false], got %+v", mutedEvs)
	}

	// Conversational turn mentioning "muted" must not trigger a status change.
	evsConv, _, _ := a.feed([]byte("● You were muted on the call earlier, let's continue.\r\n"))
	for _, ev := range evsConv {
		if ev.Muted != nil {
			t.Fatalf("conversational text falsely changed mute status: %+v", ev)
		}
	}

	// Muted status bar toggles to muted=true.
	evsMute, _, _ := a.feed([]byte("● Live 00:12 · muted · f6 unmute · f7 hang up\r\n"))
	mutedEvs = nil
	for _, ev := range evsMute {
		if ev.Muted != nil {
			mutedEvs = append(mutedEvs, *ev.Muted)
		}
	}
	if len(mutedEvs) != 1 || !mutedEvs[0] {
		t.Fatalf("expected muted event [true], got %+v", mutedEvs)
	}

	// Unmuted status bar toggles back to muted=false.
	evsUnmute, _, _ := a.feed([]byte("● Live 00:15 · listening · f6 mute · f7 hang up\r\n"))
	mutedEvs = nil
	for _, ev := range evsUnmute {
		if ev.Muted != nil {
			mutedEvs = append(mutedEvs, *ev.Muted)
		}
	}
	if len(mutedEvs) != 1 || mutedEvs[0] {
		t.Fatalf("expected unmuted event [false], got %+v", mutedEvs)
	}
}

type fakePTYRecorder struct {
	mu      sync.Mutex
	writes  []string
	onClose func()
}

func (f *fakePTYRecorder) Read([]byte) (int, error)  { return 0, io.EOF }
func (f *fakePTYRecorder) Write(p []byte) (int, error) {
	f.mu.Lock()
	f.writes = append(f.writes, string(p))
	f.mu.Unlock()
	return len(p), nil
}
func (f *fakePTYRecorder) Resize(uint16, uint16) error { return nil }
func (f *fakePTYRecorder) Close() error {
	if f.onClose != nil {
		f.onClose()
	}
	return nil
}
func (f *fakePTYRecorder) CloseOutput() error          { return nil }
func (f *fakePTYRecorder) Wait() error                 { return nil }
func (f *fakePTYRecorder) TerminateGraceful()          {}
func (f *fakePTYRecorder) TerminateForce()             {}
func (f *fakePTYRecorder) IsBenignReadErr(error) bool  { return true }
func (f *fakePTYRecorder) Writes() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.writes...)
}

func TestSessionSetMutedAndToggleMute(t *testing.T) {
	ptyRec := &fakePTYRecorder{}
	s := &Session{
		id:       "iv-mute-test",
		pty:      ptyRec,
		state:    StateStarting,
		analyzer: newOutputAnalyzer(),
		subs:     map[chan Event]struct{}{},
	}

	if err := s.SetMuted(true); err == nil {
		t.Fatalf("expected SetMuted to fail before StateVoiceLive")
	}

	s.mu.Lock()
	s.state = StateVoiceLive
	s.mu.Unlock()

	// Idempotent unmute when already unmuted should not write F6.
	if err := s.SetMuted(false); err != nil {
		t.Fatalf("idempotent SetMuted(false): %v", err)
	}
	if len(ptyRec.Writes()) != 0 {
		t.Fatalf("expected no PTY writes for idempotent unmute, got %v", ptyRec.Writes())
	}

	// Mute sends F6 (\x1b[17~) once.
	if err := s.SetMuted(true); err != nil {
		t.Fatalf("SetMuted(true): %v", err)
	}
	if err := s.SetMuted(true); err != nil {
		t.Fatalf("idempotent SetMuted(true): %v", err)
	}
	writes := ptyRec.Writes()
	if len(writes) != 1 || writes[0] != "\x1b[17~" {
		t.Fatalf("expected single F6 escape write, got %q", writes)
	}
	if !s.Muted() {
		t.Fatalf("expected Muted() == true")
	}

	// ToggleMute unmutes and sends F6 again.
	next, err := s.ToggleMute()
	if err != nil {
		t.Fatalf("ToggleMute: %v", err)
	}
	if next || s.Muted() {
		t.Fatalf("expected unmuted after ToggleMute, got %v", next)
	}
	writes = ptyRec.Writes()
	if len(writes) != 2 || writes[1] != "\x1b[17~" {
		t.Fatalf("expected second F6 escape write, got %q", writes)
	}
}

func TestBuildInterviewPromptIncludesMemoryAndDeepProbing(t *testing.T) {
	p := BuildInterviewPrompt(SetupContext{
		InterviewFocus:  "Projects & Resume Deep-Dive",
		LearnedMemory:   "[Candidate Learned Memory]\n- StreamForge: Go + Kafka pipeline",
		LiveMemoryPath:  "authorized/session_memory.md",
		AuthorizedPaths: []string{"authorized/session_memory.md"},
	})
	for _, want := range []string{
		"PROJECT DEEP-DIVE LADDER",
		"LIVE WORKING MEMORY, HONEST ATTRIBUTION & ANCHOR RULE",
		"MANDATORY QUESTION-PER-TURN RULE",
		"authorized/session_memory.md",
		"StreamForge: Go + Kafka pipeline",
		"4 to 6 progressive deep follow-up turns",
	} {
		if !strings.Contains(p, want) {
			t.Fatalf("expected prompt to contain %q\nprompt:\n%s", want, p)
		}
	}
}

func TestSessionMemoryAnchorSilentAndRemindAgent(t *testing.T) {
	tmp := t.TempDir()
	memFile := filepath.Join(tmp, "session_memory.md")
	ptyRec := &fakePTYRecorder{}
	s := &Session{
		id:             "iv-mem-test",
		pty:            ptyRec,
		liveMemoryPath: memFile,
		state:          StateVoiceLive,
		analyzer:       newOutputAnalyzer(),
		subs:           map[chan Event]struct{}{},
	}

	// Silent pin: writes session_memory.md without interrupting PTY.
	if err := s.SendMemoryAnchor("Rate limiter uses Redis Lua scripts at 10k RPS.", false); err != nil {
		t.Fatalf("SendMemoryAnchor silent: %v", err)
	}
	if len(ptyRec.Writes()) != 0 {
		t.Fatalf("expected zero PTY writes for silent memory pin, got %v", ptyRec.Writes())
	}
	data, err := os.ReadFile(memFile)
	if err != nil || !strings.Contains(string(data), "Redis Lua scripts at 10k RPS") {
		t.Fatalf("expected pinned fact in session_memory.md, got err=%v data=%q", err, string(data))
	}

	// Remind agent: updates file + sends Context Anchor to PTY and records transcript turn.
	if err := s.SendMemoryAnchor("Handled clock skew via Redis TIME.", true); err != nil {
		t.Fatalf("SendMemoryAnchor remind: %v", err)
	}
	writes := ptyRec.Writes()
	if len(writes) < 2 || !strings.Contains(writes[0], "Candidate Context Anchor") {
		t.Fatalf("expected Context Anchor PTY write, got %v", writes)
	}
	turns, _ := s.TranscriptSnapshot()
	if len(turns) != 1 || !strings.Contains(turns[0].Text, "[Memory Anchor] Handled clock skew via Redis TIME.") {
		t.Fatalf("expected Memory Anchor transcript turn, got %+v", turns)
	}
}

func TestTranscriptStripsGenericGreetingAndCrossTurnDuplicatesAndSendNoteEscapesQuery(t *testing.T) {
	// 1. Generic "Hello there! I am ready to help..." without '?' is superseded by formal welcome.
	a := newOutputAnalyzer()
	_, _, _ = a.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))
	_, _, _ = a.feed([]byte("\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"Hello there! I am ready to help you with whatever you need today. Hello Pradeep, welcome to the interview. Let's dive straight into your Rendis project. Walk me through the exact data flow?\r\n"))
	turns, _ := a.transcript.snapshot()
	var ints []string
	for _, tr := range turns {
		if tr.Speaker == "interviewer" {
			ints = append(ints, tr.Text)
		}
	}
	if len(ints) != 1 || strings.Contains(ints[0], "whatever you need today") || !strings.Contains(ints[0], "Rendis project") {
		t.Fatalf("expected generic assistant greeting stripped, got %#v", ints)
	}

	// 2. Cross-turn interviewer duplicate question (e.g., #5 repeated inside #7) is deduplicated.
	_, _, _ = a.feed([]byte("\x1b[2J\x1b[1;1H" +
		"> I built Rendis to host Redis on Render.\r\n" +
		"It sounds like an interesting workaround! Let's dive straight into your Rendis project. Walk me through the exact data flow? Also how did you bridge WebSocket frames to TCP?\r\n"))
	turns2, _ := a.transcript.snapshot()
	var ints2 []string
	for _, tr := range turns2 {
		if tr.Speaker == "interviewer" {
			ints2 = append(ints2, tr.Text)
		}
	}
	if len(ints2) != 2 {
		t.Fatalf("expected 2 interviewer turns, got %d: %#v", len(ints2), ints2)
	}
	if strings.Contains(ints2[1], "Walk me through the exact data flow") || !strings.Contains(ints2[1], "bridge WebSocket frames") {
		t.Fatalf("expected repeated question stripped from turn 2, got %q", ints2[1])
	}

	// 3. SendNote starting with '?' or '/' prefixes "Note: " on PTY so agy doesn't open shortcut overlay.
	ptyRec := &fakePTYRecorder{}
	s := &Session{
		id:       "iv-note-escape",
		pty:      ptyRec,
		state:    StateVoiceLive,
		analyzer: newOutputAnalyzer(),
		subs:     map[chan Event]struct{}{},
	}
	if err := s.SendNote("? agent not responding"); err != nil {
		t.Fatalf("SendNote: %v", err)
	}
	writes := ptyRec.Writes()
	if len(writes) < 2 || writes[0] != "Note: ? agent not responding" {
		t.Fatalf("expected escaped PTY write starting with 'Note: ', got %#v", writes)
	}
	noteTurns, _ := s.TranscriptSnapshot()
	if len(noteTurns) != 1 || noteTurns[0].Text != "[Note] ? agent not responding" {
		t.Fatalf("expected original text preserved in transcript, got %+v", noteTurns)
	}
}

func TestVoiceNarrationClippedEndMarkerFullHistoryReconcileAndNoteDedup(t *testing.T) {
	// 1. Partial tool-call announcements ("To synchronize routines,", "To explore state management,")
	// and glued preambles are stripped cleanly, while real questions remain intact.
	a := newOutputAnalyzer()
	_, _, _ = a.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))
	_, _, end1 := a.feed([]byte("\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"● To synchronize routines,\r\n" +
		"● To explore state management,\r\n" +
		"● To synchronize routines, How did you handle backpressure in your bridge?\r\n"))
	if end1 {
		t.Fatalf("did not expect endRequested yet")
	}
	turns, _ := a.transcript.snapshot()
	var ints []string
	for _, tr := range turns {
		if tr.Speaker == "interviewer" {
			ints = append(ints, tr.Text)
		}
	}
	if len(ints) != 1 || ints[0] != "How did you handle backpressure in your bridge?" {
		t.Fatalf("expected partial tool-call narration stripped, got %#v", ints)
	}

	// 2. Clipped [END_INTERVIEW] at terminal margin ([END_INTERVI) or split across lines triggers endRequested and strips marker.
	_, _, endClipped := a.feed([]byte("\x1b[2J\x1b[1;1H" +
		"Thank you for your time today. [END_INTERVI\r\n"))
	if !endClipped {
		t.Fatalf("expected endRequested=true for clipped [END_INTERVI")
	}
	turnsEnd, _ := a.transcript.snapshot()
	lastInt := turnsEnd[len(turnsEnd)-1]
	if strings.Contains(lastInt.Text, "[END_INTER") || lastInt.Text != "Thank you for your time today." {
		t.Fatalf("expected clipped marker stripped cleanly, got %q", lastInt.Text)
	}

	aSplit := newOutputAnalyzer()
	_, _, _ = aSplit.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))
	_, _, endSplit := aSplit.feed([]byte("\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"We will wrap up here. [END_INTERVI\r\nEW]\r\n"))
	if !endSplit {
		t.Fatalf("expected endRequested=true for split [END_INTERVI / EW]")
	}
	turnsSplit, _ := aSplit.transcript.snapshot()
	for _, tr := range turnsSplit {
		if strings.Contains(tr.Text, "EW]") || strings.Contains(tr.Text, "[END_INTER") {
			t.Fatalf("expected split end marker completely stripped, got %+v", turnsSplit)
		}
	}

	// 3. reconcileDialog searches full history (>20 turns) without replaying older turns on scrollback,
	// while still emitting a brand-new single short "No." turn.
	p := newTranscriptParser()
	p.setActive(true)
	var history []models.InterviewTurn
	for i := 0; i < 32; i++ {
		if i == 2 {
			history = append(history, models.InterviewTurn{Speaker: "candidate", Text: "No."})
			continue
		}
		sp := "interviewer"
		if i%2 == 1 {
			sp = "candidate"
		}
		history = append(history, models.InterviewTurn{
			Speaker: sp,
			Text:    fmt.Sprintf("Turn %d covers component-%d design, latency-%d budget, and failover-%d strategy.", i+1, i+10, i*7, i+99),
		})
	}
	p.reconcileDialog(history, false)
	beforeTurns, _ := p.snapshot()
	if len(beforeTurns) != 32 {
		t.Fatalf("expected 32 initial turns, got %d", len(beforeTurns))
	}

	// Redraw showing turns 5..24 (starting 27 turns back from the end, >20 turns limit).
	replayedWindow := append([]models.InterviewTurn(nil), history[4:24]...)
	emitted := p.reconcileDialog(replayedWindow, false)
	if len(emitted) != 0 {
		t.Fatalf("expected 0 emitted turns for scrolled window past 20 turns, got %d: %+v", len(emitted), emitted)
	}

	// Now a brand new single short "No." arrives at turn 33: must NOT align to turn 3 ("No.").
	emittedNo := p.reconcileDialog([]models.InterviewTurn{{Speaker: "candidate", Text: "No."}}, false)
	if len(emittedNo) != 1 || emittedNo[0].Text != "No." {
		t.Fatalf("expected new short 'No.' turn to be emitted, got %+v", emittedNo)
	}

	// 4. SendNote("???") followed by PTY echo "> Note: ???" does not create duplicate bubbles.
	aNote := newOutputAnalyzer()
	_, _, _ = aNote.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))
	ptyRec := &fakePTYRecorder{}
	s := &Session{
		id:       "iv-note-dup-test",
		pty:      ptyRec,
		state:    StateVoiceLive,
		analyzer: aNote,
		subs:     map[chan Event]struct{}{},
	}
	if err := s.SendNote("???"); err != nil {
		t.Fatalf("SendNote('???'): %v", err)
	}
	s.mu.Lock()
	evsNote, _, _ := s.analyzer.feed([]byte("\x1b[?1049h\x1b[2J\x1b[1;1H> Note: ???\r\n"))
	s.mu.Unlock()
	if len(evsNote) != 0 {
		for _, ev := range evsNote {
			if ev.Type == "transcript" {
				t.Fatalf("expected no duplicate transcript event for escaped Note echo, got %+v", ev)
			}
		}
	}
	noteSnap, _ := s.TranscriptSnapshot()
	var candCount int
	for _, tr := range noteSnap {
		if tr.Speaker == "candidate" {
			candCount++
		}
	}
	if candCount != 1 {
		t.Fatalf("expected exactly 1 candidate note bubble, got %d: %+v", candCount, noteSnap)
	}
}

func TestIsExplicitCandidateEndRequestAndSendNoteAutoEnds(t *testing.T) {
	positives := []string{
		"End the interview",
		"End the interview.",
		"Please end the interview now.",
		"Stop the interview",
		"I want to end the interview",
		"Let's wrap up the interview",
		"Can we end the interview?",
		"[Note] End the interview",
	}
	for _, p := range positives {
		if !IsExplicitCandidateEndRequest(p) {
			t.Fatalf("expected IsExplicitCandidateEndRequest(%q) == true", p)
		}
	}

	negatives := []string{
		"What happens at the end of the interview?",
		"In my previous interview I built a cache",
		"I don't know, let's move on",
		"No.",
	}
	for _, n := range negatives {
		if IsExplicitCandidateEndRequest(n) {
			t.Fatalf("expected IsExplicitCandidateEndRequest(%q) == false", n)
		}
	}

	// Verify SendNote("End the interview") schedules termination even if agy ignores it.
	exited := make(chan struct{})
	var closeOnce sync.Once
	ptyRec := &fakePTYRecorder{
		onClose: func() { closeOnce.Do(func() { close(exited) }) },
	}
	s := &Session{
		id:       "iv-cand-end",
		cfg:      ManagerConfig{AgentEndGrace: 40 * time.Millisecond, StopVoiceGrace: 20 * time.Millisecond, StopExitGrace: 20 * time.Millisecond, KillGrace: 20 * time.Millisecond},
		pty:      ptyRec,
		state:    StateVoiceLive,
		analyzer: newOutputAnalyzer(),
		subs:     map[chan Event]struct{}{},
		stopCh:   make(chan struct{}),
		readDone: make(chan struct{}),
		exited:   exited,
	}
	if err := s.SendNote("End the interview"); err != nil {
		t.Fatalf("SendNote: %v", err)
	}
	deadline := time.Now().Add(500 * time.Millisecond)
	for time.Now().Before(deadline) {
		if s.EndReason() == "user_stopped" {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if s.EndReason() != "user_stopped" {
		t.Fatalf("expected EndReason 'user_stopped' after explicit candidate end request, got %q", s.EndReason())
	}
}

func TestQueuedChromeNarrationVerbsAndClippedFragmentDedup(t *testing.T) {
	a := newOutputAnalyzer()
	_, _, _ = a.feed([]byte("> /voice live\r\n● Live 00:00 · listening · f6 mute\r\n"))

	// Simulate real patterns observed in iv-1b03ede4d9411671:
	// 1. "To synthesize ..., I'll record ..." and "To ensure ..., I'll dig deeper ..."
	// 2. Clipped fragment "In Go, concurrent gorout" after full question
	// 3. Queued-message UI chrome ("▸ Please ask...", "(alt+m to send immediately)", "Press up to edit queued messages")
	_, _, _ = a.feed([]byte("\x1b[?1049h\x1b[2J\x1b[1;1H" +
		"To synthesize your WebSocket and RESP parsing explanation, I'll record the architecture details.\r\n" +
		"In Go, concurrent goroutines reading and writing a plain map will panic without synchronization. How did you synchronize access?\r\n"))
	_, _, _ = a.feed([]byte("\x1b[2J\x1b[1;1H" +
		"In Go, concurrent goroutines reading and writing a plain map will panic without synchronization. How did you synchronize access?\r\n" +
		"In Go, concurrent gorout\r\n" +
		"> I used sync.RWMutex.\r\n" +
		"▸ Please ask your next follow-up question. (alt+m to send immediately)\r\n" +
		"Press up to edit queued messages                                                         auto · Gemini Hydrogen · high\r\n" +
		"To ensure zero data loss on restart, I'll dig deeper into your graceful shutdown handlers.\r\n" +
		"How did you handle connection limits? ▸ next\r\n" +
		"Note: ????\r\n"))

	turns, _ := a.transcript.snapshot()
	var ints []string
	for _, tr := range turns {
		if tr.Speaker == "interviewer" {
			ints = append(ints, tr.Text)
		}
	}
	if len(ints) != 2 {
		t.Fatalf("expected exactly 2 clean interviewer turns, got %d: %#v", len(ints), ints)
	}
	if ints[0] != "In Go, concurrent goroutines reading and writing a plain map will panic without synchronization. How did you synchronize access?" {
		t.Fatalf("unexpected turn 1: %q", ints[0])
	}
	if ints[1] != "How did you handle connection limits?" {
		t.Fatalf("unexpected turn 2: %q", ints[1])
	}
}


