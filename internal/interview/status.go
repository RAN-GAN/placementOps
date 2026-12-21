package interview

import (
	"regexp"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

// SessionState describes the lifecycle state of a mock interview PTY session.
type SessionState string

const (
	StateStarting        SessionState = "starting"
	StateConnectingVoice SessionState = "connecting_voice"
	StateVoiceLive       SessionState = "voice_live"
	StateAuthRequired    SessionState = "auth_required"
	StateStopping        SessionState = "stopping"
	StateStopped         SessionState = "stopped"
	StateError           SessionState = "error"
)

// Event is streamed from the Go PTY session manager to connected WebSocket clients.
type Event struct {
	Type      string                `json:"type"`                 // output, status, warning, error, transcript
	State     SessionState          `json:"state,omitempty"`      // current session state
	TurnState string                `json:"turn_state,omitempty"` // listening, thinking, speaking
	Muted     *bool                 `json:"muted,omitempty"`      // current live microphone mute state
	Code      string                `json:"code,omitempty"`       // machine-readable reason/hint
	Message   string                `json:"message,omitempty"`    // human-readable status/error
	DataB64   string                `json:"data_b64,omitempty"`   // base64 PTY chunk for output events
	Turn      *models.InterviewTurn `json:"turn,omitempty"`       // structured transcript turn
	Timestamp int64                 `json:"timestamp"`
}

var (
	oscSeqRe = regexp.MustCompile(`\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)`)
	csiSeqRe = regexp.MustCompile(`\x1b\[[0-9;?<>!=]*[ -/]*[@-~]`)
	escSeqRe = regexp.MustCompile(`\x1b[@-Z\\-_]`)
)

// StripANSI removes terminal escape sequences so output status inspection can
// match plain text cleanly while leaving the raw PTY stream untouched.
func StripANSI(s string) string {
	s = oscSeqRe.ReplaceAllString(s, "")
	s = csiSeqRe.ReplaceAllString(s, "")
	s = escSeqRe.ReplaceAllString(s, "")
	s = strings.ReplaceAll(s, "\r", "\n")
	return s
}

type outputAnalyzer struct {
	tail          string
	sawRender     bool
	sawSigningIn  bool
	sawTrust      bool
	sawSignedIn   bool
	sawSettings   bool
	isGenerating  bool
	sawPrompt     bool
	inLoginMenu   bool
	authEmitted   bool
	quotaEmitted  bool
	voiceStarting bool
	voiceEmitted  bool
	voiceStopped   bool
	sawQueuedHint  bool
	lastTurnState  string
	lastMuted     *bool
	transcript    *transcriptParser
}

func newOutputAnalyzer() *outputAnalyzer {
	return &outputAnalyzer{
		transcript: newTranscriptParser(),
	}
}

func (a *outputAnalyzer) feed(raw []byte) (events []Event, needsTrustConfirm bool, endRequested bool) {
	if a.transcript == nil {
		a.transcript = newTranscriptParser()
	}
	clean := StripANSI(string(raw))
	if strings.TrimSpace(clean) != "" {
		a.sawRender = true
	}

	a.tail += clean
	if len(a.tail) > 12288 {
		a.tail = a.tail[len(a.tail)-12288:]
	}
	lower := strings.ToLower(a.tail)
	chunkLower := strings.ToLower(clean)
	now := time.Now().UnixMilli()

	// Track transient startup login/keyring check vs signed-in transitions.
	if containsAny(chunkLower, "signing in", "currently not signed in", "select login method", "continue with google") {
		a.sawSigningIn = true
		a.inLoginMenu = true
	}

	if containsAny(chunkLower, "do you trust the contents", "yes, i trust this folder") {
		if !a.sawTrust {
			needsTrustConfirm = true
		}
		a.sawTrust = true
		a.sawSignedIn = true
		a.inLoginMenu = false
	}

	a.sawQueuedHint = containsAny(chunkLower, "(alt+m to send immediately)", "press up to edit queued messages")
	if containsAny(chunkLower, "generating", "esc to cancel") {
		a.sawSignedIn = true
		a.isGenerating = true
		a.inLoginMenu = false
	}

	if containsAny(chunkLower, "accessing workspace", "antigravity cli 1.", "? for shortcuts", "type a message", "ask anything", "auto mode:") {
		a.sawSignedIn = true
		a.inLoginMenu = false
	}

	if containsAny(chunkLower, "auto mode:", "google ai pro", "type a message") {
		a.sawSettings = true
	}

	if containsAny(chunkLower, "? for shortcuts", "type a message", "ask anything") {
		a.isGenerating = false
		a.sawPrompt = true
	} else if !a.inLoginMenu && a.sawSignedIn && (strings.Contains(a.tail, "❯") || strings.Contains(chunkLower, "\n>")) {
		a.sawPrompt = true
	}

	// Immediate hard auth failure signals (never match transient startup banner).
	if !a.authEmitted && containsAny(lower,
		"not logged in",
		"please log in",
		"authentication required",
		"run `agy login`",
		"run \"agy login\"",
		"credentials not found",
		"unauthorized",
	) {
		a.authEmitted = true
		events = append(events, Event{
			Type:      "status",
			State:     StateAuthRequired,
			Code:      "auth_required",
			Message:   "Google account sign-in is required for /voice live. Run `agy login` in a terminal (or complete sign-in) and restart the mock interview.",
			Timestamp: now,
		})
	}

	if !a.quotaEmitted && containsAny(lower,
		"quota",
		"rate limit",
		"usage limit",
		"resource_exhausted",
		"resource exhausted",
		"too many requests",
		"status 429",
	) {
		a.quotaEmitted = true
		events = append(events, Event{
			Type:      "warning",
			Code:      "quota_warning",
			Message:   "Quota or rate-limit message detected. Check `/usage` (or `agy usage`) if you are on a promotional or trial Pro quota.",
			Timestamp: now,
		})
	}

	if containsAny(chunkLower, "live mode isn't available in this session", "live mode is not available") {
		events = append(events, Event{
			Type:      "warning",
			Code:      "voice_unavailable",
			Message:   "agy reported `/voice live` was not ready yet; click Send /voice live or check your Google AI Pro sign-in.",
			Timestamp: now,
		})
	}

	// Connecting voice phase (before listening actually begins).
	if !a.voiceStarting && !a.voiceEmitted && containsAny(lower, "started voice chat", "● live 00:00 · starting") {
		a.voiceStarting = true
		events = append(events, Event{
			Type:      "status",
			State:     StateConnectingVoice,
			Code:      "connecting_voice",
			Message:   "Connecting microphone & Gemini Live audio stream...",
			Timestamp: now,
		})
	}

	// Voice live active ONLY when agy reports listening / active voice mode
	// (never on our own echoed `/voice live` command).
	if !a.voiceEmitted && containsAny(lower,
		"listening · f6 mute",
		"● live 00:00 · listening",
		"● live 00:01 · listening",
		"gemini live voice mode active",
		"voice mode active",
	) {
		a.voiceEmitted = true
		a.transcript.setActive(true)
		startTurn := models.InterviewTurn{
			Speaker:   "system",
			Text:      "Interview started — Voice Live is active. Wait for Question 1, then speak clearly into your microphone.",
			Timestamp: now,
		}
		startTurn = a.transcript.appendExplicit(startTurn)
		events = append(events,
			Event{
				Type:      "status",
				State:     StateVoiceLive,
				Code:      "voice_live",
				Message:   "Interview Started — Voice Live is active. Interviewer will ask Question 1 shortly.",
				Timestamp: now,
			},
			Event{
				Type:      "transcript",
				Turn:      &startTurn,
				Timestamp: now,
			},
		)
	}

	if !a.voiceStopped && containsAny(chunkLower, "stopped voice chat", "voice chat ended", "live mode disconnected") {
		a.voiceStopped = true
		if a.voiceEmitted {
			events = append(events, Event{
				Type:      "warning",
				Code:      "voice_unavailable",
				Message:   "Live voice connection dropped. Click Reconnect Voice or continue in the thread below.",
				Timestamp: now,
			})
		}
	}

	if a.transcript == nil {
		a.transcript = newTranscriptParser()
	}
	turns, endReq := a.transcript.feedRaw(raw)
	if endReq {
		endRequested = true
	}
	interviewerSpoke := false
	for i := range turns {
		tCopy := turns[i]
		if tCopy.Speaker == "interviewer" {
			interviewerSpoke = true
		}
		events = append(events, Event{
			Type:      "transcript",
			Turn:      &tCopy,
			Timestamp: tCopy.Timestamp,
		})
	}

	if a.voiceEmitted && !a.voiceStopped {
		nextTurnState := ""
		switch {
		case a.isGenerating || containsAny(chunkLower, "thinking...", "generating"):
			nextTurnState = "thinking"
		case interviewerSpoke:
			nextTurnState = "speaking"
		case containsAny(chunkLower, "listening ·", "? for shortcuts", "type a message"):
			nextTurnState = "listening"
		}
		if nextTurnState != "" && nextTurnState != a.lastTurnState {
			a.lastTurnState = nextTurnState
			events = append(events, Event{
				Type:      "status",
				State:     StateVoiceLive,
				TurnState: nextTurnState,
				Code:      "turn_state",
				Timestamp: now,
			})
		}
		if nextMuted, foundMute := detectVoiceMuteStatus(chunkLower); foundMute {
			if a.lastMuted == nil || *a.lastMuted != nextMuted {
				mVal := nextMuted
				a.lastMuted = &mVal
				code := "mic_unmuted"
				if nextMuted {
					code = "mic_muted"
				}
				events = append(events, Event{
					Type:      "status",
					State:     StateVoiceLive,
					Muted:     &mVal,
					Code:      code,
					Timestamp: now,
				})
			}
		}
	}

	return events, needsTrustConfirm, endRequested
}

// resetVoiceForReconnect clears transient voice-mode flags before re-issuing `/voice live`.
func (a *outputAnalyzer) resetVoiceForReconnect() {
	a.voiceStarting = false
	a.voiceEmitted = false
	a.voiceStopped = false
	a.lastTurnState = ""
}

// readyToTriggerVoice reports whether agy has finished auth/trust/turn-1 and
// rendered an idle interactive prompt ready to accept `/voice live`.
func (a *outputAnalyzer) readyToTriggerVoice() bool {
	if a.authEmitted || a.voiceEmitted || a.voiceStarting || a.inLoginMenu || a.isGenerating {
		return false
	}
	if !a.sawPrompt {
		return false
	}
	if a.sawSignedIn && !a.sawSettings && strings.Contains(strings.ToLower(a.tail), "antigravity cli") {
		return false
	}
	return true
}

func detectVoiceMuteStatus(cleanLower string) (muted bool, found bool) {
	lines := strings.Split(cleanLower, "\n")
	for _, raw := range lines {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		if strings.Contains(line, "f6 unmute") {
			return true, true
		}
		if strings.Contains(line, "● live") && (strings.Contains(line, "· muted") || strings.Contains(line, "muted ·")) {
			return true, true
		}
		if strings.Contains(line, "f6 mute") {
			return false, true
		}
	}
	return false, false
}

func containsAny(haystack string, needles ...string) bool {
	for _, n := range needles {
		if strings.Contains(haystack, n) {
			return true
		}
	}
	return false
}
