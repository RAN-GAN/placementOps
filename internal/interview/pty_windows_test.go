//go:build windows

package interview

import (
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf16"
)

func TestWindowsEnvBlockAndClamp(t *testing.T) {
	if got := clampCoord(0, 120); got != 120 {
		t.Fatalf("clampCoord(0, 120) = %d, want 120", got)
	}
	if got := clampCoord(50000, 120); got != 32767 {
		t.Fatalf("clampCoord(50000, 120) = %d, want 32767", got)
	}
	if got := clampCoord(80, 120); got != 80 {
		t.Fatalf("clampCoord(80, 120) = %d, want 80", got)
	}

	block, err := createWindowsEnvBlock([]string{
		"z_var=2",
		"INVALID_NO_EQ",
		"A_VAR=1",
		"bad\x00key=val",
	})
	if err != nil {
		t.Fatalf("createWindowsEnvBlock failed: %v", err)
	}
	decoded := string(utf16.Decode(block))
	want := "A_VAR=1\x00z_var=2\x00\x00"
	if decoded != want {
		t.Fatalf("env block = %q, want %q", decoded, want)
	}
}

func TestWindowsConPTYAvailabilityAndLifecycle(t *testing.T) {
	tmp := t.TempDir()
	fakeAgy := filepath.Join(tmp, "fake-agy.cmd")
	script := "@echo off\r\n" +
		"echo PWD=%CD%\r\n" +
		"if defined PLACEMENT_API_URL (echo API=%PLACEMENT_API_URL%) else (echo API=unset)\r\n" +
		"echo Type a message\r\n" +
		":loop\r\n" +
		"set \"line=\"\r\n" +
		"set /p \"line=\"\r\n" +
		"if errorlevel 1 goto :eof\r\n" +
		"if \"%line%\"==\"/voice live\" (\r\n" +
		"  echo Gemini Live voice mode active\r\n" +
		"  goto :loop\r\n" +
		")\r\n" +
		"if \"%line%\"==\"/voice stop\" (\r\n" +
		"  echo VOICE_MODE_STOPPED\r\n" +
		"  exit /b 0\r\n" +
		")\r\n" +
		"if \"%line%\"==\"Hello, I am ready.\" (\r\n" +
		"  echo GOT_START_SIGNAL\r\n" +
		"  goto :loop\r\n" +
		")\r\n" +
		"echo GOT_%line%\r\n" +
		"goto :loop\r\n"

	if err := os.WriteFile(fakeAgy, []byte(script), 0o600); err != nil {
		t.Fatalf("write fake agy cmd: %v", err)
	}

	t.Setenv("PLACEMENT_API_URL", "http://127.0.0.1:9999")
	t.Setenv("PLACEMENT_DATA_DIR", `C:\should\not\leak`)

	mgr := NewManager(ManagerConfig{
		Binary:                fakeAgy,
		VoiceTriggerDelay:     120 * time.Millisecond,
		VoiceStartSignalDelay: 80 * time.Millisecond,
		EnableAutoStartSignal: true,
		StopVoiceGrace:        2000 * time.Millisecond,
		StopExitGrace:         500 * time.Millisecond,
		KillGrace:             500 * time.Millisecond,
	})
	defer mgr.Close()

	av := mgr.CheckAvailability(context.Background(), true)
	if !av.PTYSupported || !av.Available {
		t.Fatalf("expected ConPTY supported and binary available, got %+v", av)
	}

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
	if sessionDir == "" {
		t.Fatalf("expected non-empty sessionDir")
	}
	if _, err := os.Stat(filepath.Join(sessionDir, "authorized", "1_notes.txt")); err != nil {
		t.Fatalf("expected staged file: %v", err)
	}

	replay, ch, unsub := sess.Subscribe()
	defer unsub()

	var decoded strings.Builder
	sawVoiceLive := false
	consume := func(ev Event) {
		if ev.Type == "output" && ev.DataB64 != "" {
			if raw, decErr := base64.StdEncoding.DecodeString(ev.DataB64); decErr == nil {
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
		deadline := time.After(8 * time.Second)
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
		t.Fatalf("expected PLACEMENT_API_URL to be unset in ConPTY env, got:\n%s", decoded.String())
	}
	if !strings.Contains(strings.ToLower(decoded.String()), "pwd="+strings.ToLower(sessionDir)) {
		t.Fatalf("expected PWD=%s, got:\n%s", sessionDir, decoded.String())
	}

	if err := sess.Resize(100, 40); err != nil {
		t.Fatalf("Resize failed: %v", err)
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
		t.Fatalf("expected stopped session, got ended=%v state=%s", sess.IsEnded(), sess.State())
	}
	if !strings.Contains(decoded.String(), "VOICE_MODE_STOPPED") {
		t.Fatalf("expected /voice stop output, got:\n%s", decoded.String())
	}
	if _, err := os.Stat(sessionDir); !os.IsNotExist(err) {
		t.Fatalf("expected isolated sessionDir %q to be removed, err=%v", sessionDir, err)
	}
}

func TestWindowsConPTYForceTermination(t *testing.T) {
	tmp := t.TempDir()
	fakeAgy := filepath.Join(tmp, "stubborn-agy.cmd")
	script := "@echo off\r\n" +
		"echo Type a message\r\n" +
		":spin\r\n" +
		"ping -n 2 127.0.0.1 >nul\r\n" +
		"goto :spin\r\n"
	if err := os.WriteFile(fakeAgy, []byte(script), 0o600); err != nil {
		t.Fatalf("write stubborn cmd: %v", err)
	}

	mgr := NewManager(ManagerConfig{
		Binary:         fakeAgy,
		DisableAutoVoice: true,
		StopVoiceGrace: 100 * time.Millisecond,
		StopExitGrace:  100 * time.Millisecond,
		KillGrace:      150 * time.Millisecond,
	})
	defer mgr.Close()

	sess, err := mgr.Start(context.Background(), SetupContext{Company: "KillTest"}, nil, nil)
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	sessionDir := sess.SessionDir()

	done := make(chan error, 1)
	go func() {
		done <- sess.Stop()
	}()

	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("Stop returned error: %v", err)
		}
	case <-time.After(6 * time.Second):
		t.Fatalf("Stop hung on stubborn ConPTY process")
	}

	if !sess.IsEnded() {
		t.Fatalf("expected session to be ended")
	}
	if _, err := os.Stat(sessionDir); !os.IsNotExist(err) {
		t.Fatalf("expected sessionDir %q to be removed, err=%v", sessionDir, err)
	}
}
