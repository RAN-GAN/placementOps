package db

import (
	"database/sql"
	"encoding/json"
	"time"
)

// CodingSessionRecord indexes a Coding Lab session in SQLite.
type CodingSessionRecord struct {
	ID               string     `json:"id"`
	ChallengeID      string     `json:"challenge_id"`
	ChallengeTitle   string     `json:"challenge_title"`
	ChallengeVersion string     `json:"challenge_version"`
	Language         string     `json:"language"`
	Difficulty       string     `json:"difficulty"`
	State            string     `json:"state"`
	BaseSHA          string     `json:"base_sha"`
	DurationMinutes  int        `json:"duration_minutes"`
	StartedAt        *time.Time `json:"started_at,omitempty"`
	ExpiresAt        *time.Time `json:"expires_at,omitempty"`
	SubmittedAt      *time.Time `json:"submitted_at,omitempty"`
	PassedTests      int        `json:"passed_tests"`
	FailedTests      int        `json:"failed_tests"`
	TotalTests       int        `json:"total_tests"`
	TestAttempts     int        `json:"test_attempts"`
	ReportPath       string     `json:"report_path"`
	PatchPath        string     `json:"patch_path"`
	EvalStatus       string     `json:"eval_status"`
	EvalScore        int        `json:"eval_score"`
	EvalVerdict      string     `json:"eval_verdict"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`
}

// CodingTestRunRecord indexes a single test execution attempt in SQLite.
type CodingTestRunRecord struct {
	ID          int64     `json:"id"`
	SessionID   string    `json:"session_id"`
	Attempt     int       `json:"attempt"`
	Passed      int       `json:"passed"`
	Failed      int       `json:"failed"`
	Skipped     int       `json:"skipped"`
	DurationMS  int64     `json:"duration_ms"`
	Regressions []string  `json:"regressions"`
	RawPath     string    `json:"raw_path"`
	CreatedAt   time.Time `json:"created_at"`
}

// UpsertCodingSession inserts or updates a coding_sessions row.
func (r *Repository) UpsertCodingSession(s *CodingSessionRecord) error {
	var started, expires, submitted any
	if s.StartedAt != nil {
		started = s.StartedAt.UTC()
	}
	if s.ExpiresAt != nil {
		expires = s.ExpiresAt.UTC()
	}
	if s.SubmittedAt != nil {
		submitted = s.SubmittedAt.UTC()
	}
	_, err := r.db.Exec(`
		INSERT INTO coding_sessions (
			id, challenge_id, challenge_title, challenge_version, language, difficulty,
			state, base_sha, duration_minutes,
			started_at, expires_at, submitted_at,
			passed_tests, failed_tests, total_tests, test_attempts,
			report_path, patch_path,
			eval_status, eval_score, eval_verdict,
			updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(id) DO UPDATE SET
			challenge_title = excluded.challenge_title,
			language = excluded.language,
			difficulty = excluded.difficulty,
			state = excluded.state,
			base_sha = excluded.base_sha,
			duration_minutes = excluded.duration_minutes,
			started_at = excluded.started_at,
			expires_at = excluded.expires_at,
			submitted_at = excluded.submitted_at,
			passed_tests = excluded.passed_tests,
			failed_tests = excluded.failed_tests,
			total_tests = excluded.total_tests,
			test_attempts = excluded.test_attempts,
			report_path = excluded.report_path,
			patch_path = excluded.patch_path,
			eval_status = excluded.eval_status,
			eval_score = excluded.eval_score,
			eval_verdict = excluded.eval_verdict,
			updated_at = CURRENT_TIMESTAMP
	`, s.ID, s.ChallengeID, s.ChallengeTitle, s.ChallengeVersion, s.Language, s.Difficulty,
		s.State, s.BaseSHA, s.DurationMinutes,
		started, expires, submitted,
		s.PassedTests, s.FailedTests, s.TotalTests, s.TestAttempts,
		s.ReportPath, s.PatchPath,
		s.EvalStatus, s.EvalScore, s.EvalVerdict)
	return err
}

// ListCodingSessions returns all indexed Coding Lab sessions, newest first.
func (r *Repository) ListCodingSessions(limit int) ([]*CodingSessionRecord, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := r.db.Query(`
		SELECT id, challenge_id, challenge_title, challenge_version, language, difficulty,
		       state, base_sha, duration_minutes,
		       started_at, expires_at, submitted_at,
		       passed_tests, failed_tests, total_tests, test_attempts,
		       report_path, patch_path,
		       eval_status, eval_score, eval_verdict,
		       created_at, updated_at
		FROM coding_sessions
		ORDER BY created_at DESC
		LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []*CodingSessionRecord{}
	for rows.Next() {
		rec, err := scanCodingSession(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, rec)
	}
	return out, rows.Err()
}

// GetCodingSession returns a single indexed Coding Lab session by ID.
func (r *Repository) GetCodingSession(id string) (*CodingSessionRecord, error) {
	row := r.db.QueryRow(`
		SELECT id, challenge_id, challenge_title, challenge_version, language, difficulty,
		       state, base_sha, duration_minutes,
		       started_at, expires_at, submitted_at,
		       passed_tests, failed_tests, total_tests, test_attempts,
		       report_path, patch_path,
		       eval_status, eval_score, eval_verdict,
		       created_at, updated_at
		FROM coding_sessions
		WHERE id = ?
	`, id)
	rec, err := scanCodingSession(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return rec, err
}

func scanCodingSession(s rowScanner) (*CodingSessionRecord, error) {
	var rec CodingSessionRecord
	var started, expires, submitted sql.NullTime
	if err := s.Scan(
		&rec.ID, &rec.ChallengeID, &rec.ChallengeTitle, &rec.ChallengeVersion, &rec.Language, &rec.Difficulty,
		&rec.State, &rec.BaseSHA, &rec.DurationMinutes,
		&started, &expires, &submitted,
		&rec.PassedTests, &rec.FailedTests, &rec.TotalTests, &rec.TestAttempts,
		&rec.ReportPath, &rec.PatchPath,
		&rec.EvalStatus, &rec.EvalScore, &rec.EvalVerdict,
		&rec.CreatedAt, &rec.UpdatedAt,
	); err != nil {
		return nil, err
	}
	if started.Valid {
		t := started.Time
		rec.StartedAt = &t
	}
	if expires.Valid {
		t := expires.Time
		rec.ExpiresAt = &t
	}
	if submitted.Valid {
		t := submitted.Time
		rec.SubmittedAt = &t
	}
	return &rec, nil
}

// InsertCodingTestRun records a test run attempt for a session.
func (r *Repository) InsertCodingTestRun(run *CodingTestRunRecord) error {
	regs := run.Regressions
	if regs == nil {
		regs = []string{}
	}
	regsJSON, _ := json.Marshal(regs)
	res, err := r.db.Exec(`
		INSERT INTO coding_test_runs (
			session_id, attempt, passed, failed, skipped, duration_ms, regressions_json, raw_path
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`, run.SessionID, run.Attempt, run.Passed, run.Failed, run.Skipped, run.DurationMS, string(regsJSON), run.RawPath)
	if err != nil {
		return err
	}
	id, err := res.LastInsertId()
	if err == nil {
		run.ID = id
	}
	return nil
}

// ListCodingTestRuns returns all recorded test attempts for a session ordered by attempt number.
func (r *Repository) ListCodingTestRuns(sessionID string) ([]*CodingTestRunRecord, error) {
	rows, err := r.db.Query(`
		SELECT id, session_id, attempt, passed, failed, skipped, duration_ms, regressions_json, raw_path, created_at
		FROM coding_test_runs
		WHERE session_id = ?
		ORDER BY attempt ASC
	`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []*CodingTestRunRecord{}
	for rows.Next() {
		var rec CodingTestRunRecord
		var regsJSON string
		if err := rows.Scan(
			&rec.ID, &rec.SessionID, &rec.Attempt, &rec.Passed, &rec.Failed, &rec.Skipped,
			&rec.DurationMS, &regsJSON, &rec.RawPath, &rec.CreatedAt,
		); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(regsJSON), &rec.Regressions)
		if rec.Regressions == nil {
			rec.Regressions = []string{}
		}
		out = append(out, &rec)
	}
	return out, rows.Err()
}
