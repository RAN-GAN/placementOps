//go:build windows

package interview

import (
	"context"
	"time"

	"placement-tracker/internal/models"
)

// StagedFile describes a file explicitly authorized during setup.
type StagedFile struct {
	DisplayName string
	SourcePath  string
}

// Manager is a stub on Windows where creack/pty is unsupported.
type Manager struct {
	cfg ManagerConfig
}

// NewManager creates a stub mock interview manager on Windows.
func NewManager(cfg ManagerConfig) *Manager {
	return &Manager{cfg: cfg.withDefaults()}
}

// CheckAvailability reports that PTY mock interviews require Linux or macOS.
func (m *Manager) CheckAvailability(ctx context.Context, refresh bool) Availability {
	_ = ctx
	_ = refresh
	return Availability{
		Available:    false,
		PTYSupported: false,
		Error:        ErrPTYUnsupported.Error(),
	}
}

// Start returns ErrPTYUnsupported on Windows.
func (m *Manager) Start(ctx context.Context, setup SetupContext, staged []StagedFile, onEnd func(*Session)) (*Session, error) {
	_ = ctx
	_ = setup
	_ = staged
	_ = onEnd
	return nil, ErrPTYUnsupported
}

// Get returns ErrSessionNotFound on Windows.
func (m *Manager) Get(id string) (*Session, error) {
	_ = id
	return nil, ErrSessionNotFound
}

// Close is a no-op on Windows.
func (m *Manager) Close() {}

// Session is a stub type on Windows.
type Session struct{}

func (s *Session) ID() string                                           { return "" }
func (s *Session) SessionDir() string                                   { return "" }
func (s *Session) StartedAt() time.Time                                 { return time.Time{} }
func (s *Session) EndedAt() time.Time                                   { return time.Time{} }
func (s *Session) EndReason() string                                    { return "" }
func (s *Session) State() SessionState                                  { return StateError }
func (s *Session) IsEnded() bool                                        { return true }
func (s *Session) TranscriptSnapshot() ([]models.InterviewTurn, string) { return nil, "" }
func (s *Session) Subscribe() ([]Event, <-chan Event, func()) {
	ch := make(chan Event)
	close(ch)
	return nil, ch, func() {}
}
func (s *Session) SendRaw(data string) error      { return ErrPTYUnsupported }
func (s *Session) SendNote(text string) error     { return ErrPTYUnsupported }
func (s *Session) TriggerVoice() error            { return ErrPTYUnsupported }
func (s *Session) Resize(cols, rows uint16) error { return ErrPTYUnsupported }
func (s *Session) Stop() error                    { return nil }
func (s *Session) StopWithReason(r string) error  { _ = r; return nil }
