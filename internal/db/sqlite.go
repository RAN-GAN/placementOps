package db

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

type DB struct {
	*sql.DB
	path string
}

func Open(dbPath string) (*DB, error) {
	dir := filepath.Dir(dbPath)
	if dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0755); err != nil {
			return nil, fmt.Errorf("failed to create db directory: %w", err)
		}
	}

	dsn := fmt.Sprintf("%s?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)", dbPath)
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("failed to open sqlite database: %w", err)
	}

	if err := conn.Ping(); err != nil {
		return nil, fmt.Errorf("failed to ping sqlite database: %w", err)
	}

	database := &DB{DB: conn, path: dbPath}
	if err := database.migrate(); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("failed to run migrations: %w", err)
	}

	return database, nil
}

func (d *DB) migrate() error {
	schema := `
	CREATE TABLE IF NOT EXISTS placements (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		report_number INTEGER NOT NULL DEFAULT 0,
		company_name TEXT NOT NULL,
		role TEXT NOT NULL,
		job_type TEXT DEFAULT 'Full-time',
		tier TEXT DEFAULT 'Dream',
		location TEXT DEFAULT '',
		ctc TEXT DEFAULT '',
		ctc_numeric REAL DEFAULT 0.0,
		stipend TEXT DEFAULT '',
		eligibility_verdict TEXT DEFAULT 'ELIGIBLE',
		eligibility_reasons TEXT DEFAULT '[]',
		min_cgpa REAL DEFAULT 0.0,
		min_tenth_percentage REAL DEFAULT 0.0,
		min_twelfth_percentage REAL DEFAULT 0.0,
		max_active_backlogs INTEGER DEFAULT -1,
		allowed_degrees TEXT DEFAULT '[]',
		allowed_branches TEXT DEFAULT '[]',
		graduation_year INTEGER DEFAULT 0,
		match_score INTEGER DEFAULT 0,
		matching_skills TEXT DEFAULT '[]',
		missing_skills TEXT DEFAULT '[]',
		prep_insights TEXT DEFAULT '[]',
		selection_rounds TEXT DEFAULT '[]',
		deadline TEXT DEFAULT '',
		oa_date TEXT DEFAULT '',
		interview_date TEXT DEFAULT '',
		apply_url TEXT DEFAULT '',
		raw_message TEXT DEFAULT '',
		status TEXT NOT NULL DEFAULT 'Discovered',
		notes TEXT DEFAULT '',
		source TEXT DEFAULT '',
		contact_person TEXT DEFAULT '',
		contact_email TEXT DEFAULT '',
		follow_up_date TEXT DEFAULT '',
		rejection_reason TEXT DEFAULT '',
		round_notes TEXT DEFAULT '',
		needs_reverify INTEGER DEFAULT 0,
		report_path TEXT DEFAULT '',
		uploaded_files_path TEXT DEFAULT '',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);

	CREATE INDEX IF NOT EXISTS idx_placements_status ON placements(status);
	CREATE INDEX IF NOT EXISTS idx_placements_company ON placements(company_name);
	CREATE INDEX IF NOT EXISTS idx_placements_report_number ON placements(report_number);

	CREATE TABLE IF NOT EXISTS status_history (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		placement_id INTEGER NOT NULL REFERENCES placements(id) ON DELETE CASCADE,
		from_status TEXT NOT NULL,
		to_status TEXT NOT NULL,
		changed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		source TEXT DEFAULT 'cli',
		note TEXT DEFAULT ''
	);

	CREATE INDEX IF NOT EXISTS idx_status_history_placement ON status_history(placement_id);

	CREATE TABLE IF NOT EXISTS agent_conversations (
		id TEXT PRIMARY KEY,
		title TEXT NOT NULL DEFAULT '',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);

	CREATE TABLE IF NOT EXISTS agent_messages (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
		role TEXT NOT NULL,
		content TEXT NOT NULL DEFAULT '',
		tool_name TEXT NOT NULL DEFAULT '',
		tool_input TEXT NOT NULL DEFAULT '',
		tool_output TEXT NOT NULL DEFAULT '',
		attachments TEXT NOT NULL DEFAULT '[]',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);

	CREATE INDEX IF NOT EXISTS idx_agent_messages_conversation ON agent_messages(conversation_id);
	CREATE INDEX IF NOT EXISTS idx_agent_conversations_updated ON agent_conversations(updated_at);

	CREATE TABLE IF NOT EXISTS agent_runs (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		conversation_id TEXT NOT NULL DEFAULT '',
		prompt TEXT NOT NULL DEFAULT '',
		attachments TEXT NOT NULL DEFAULT '[]',
		status TEXT NOT NULL DEFAULT 'running',
		error TEXT NOT NULL DEFAULT '',
		response TEXT NOT NULL DEFAULT '',
		result_json TEXT NOT NULL DEFAULT '',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		finished_at DATETIME
	);
	CREATE INDEX IF NOT EXISTS idx_agent_runs_conversation ON agent_runs(conversation_id);

	CREATE TABLE IF NOT EXISTS agent_drafts (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		conversation_id TEXT NOT NULL DEFAULT '',
		run_id INTEGER NOT NULL DEFAULT 0,
		payload_json TEXT NOT NULL DEFAULT '{}',
		status TEXT NOT NULL DEFAULT 'draft',
		placement_id INTEGER,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);
	CREATE INDEX IF NOT EXISTS idx_agent_drafts_conversation ON agent_drafts(conversation_id);

	CREATE TABLE IF NOT EXISTS resumes (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		placement_id INTEGER REFERENCES placements(id) ON DELETE SET NULL,
		name TEXT NOT NULL,
		slug TEXT NOT NULL UNIQUE,
		is_master INTEGER NOT NULL DEFAULT 0,
		template_id TEXT NOT NULL DEFAULT 'ats-classic',
		source_path TEXT NOT NULL,
		pdf_path TEXT NOT NULL DEFAULT '',
		page_count INTEGER NOT NULL DEFAULT 0,
		compile_status TEXT NOT NULL DEFAULT 'idle',
		compile_log TEXT NOT NULL DEFAULT '',
		tailor_notes TEXT NOT NULL DEFAULT '',
		last_compiled_at DATETIME,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);
	CREATE INDEX IF NOT EXISTS idx_resumes_placement ON resumes(placement_id);
	CREATE INDEX IF NOT EXISTS idx_resumes_updated ON resumes(updated_at DESC);

	CREATE TABLE IF NOT EXISTS resume_assistant_messages (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		resume_id INTEGER NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
		role TEXT NOT NULL,
		content TEXT NOT NULL DEFAULT '',
		proposed_source TEXT NOT NULL DEFAULT '',
		applied INTEGER NOT NULL DEFAULT 0,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);
	CREATE INDEX IF NOT EXISTS idx_resume_assistant_resume ON resume_assistant_messages(resume_id);

	CREATE TABLE IF NOT EXISTS mock_interviews (
		id TEXT PRIMARY KEY,
		placement_id INTEGER REFERENCES placements(id) ON DELETE SET NULL,
		company_name TEXT NOT NULL DEFAULT '',
		role TEXT NOT NULL DEFAULT '',
		interview_focus TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL DEFAULT 'starting',
		end_reason TEXT NOT NULL DEFAULT '',
		started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		ended_at DATETIME,
		duration_seconds INTEGER NOT NULL DEFAULT 0,
		transcript_json TEXT NOT NULL DEFAULT '[]',
		raw_log TEXT NOT NULL DEFAULT '',
		feedback_status TEXT NOT NULL DEFAULT 'pending',
		overall_score INTEGER NOT NULL DEFAULT 0,
		verdict TEXT NOT NULL DEFAULT '',
		feedback_markdown TEXT NOT NULL DEFAULT '',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);
	CREATE INDEX IF NOT EXISTS idx_mock_interviews_created ON mock_interviews(created_at DESC);
	CREATE INDEX IF NOT EXISTS idx_mock_interviews_placement ON mock_interviews(placement_id);
	`
	if _, err := d.Exec(schema); err != nil {
		return err
	}

	// Existing databases predate newer columns; add them in place.
	for _, col := range []string{
		"uploaded_files_path TEXT DEFAULT ''",
		"source TEXT DEFAULT ''",
		"contact_person TEXT DEFAULT ''",
		"contact_email TEXT DEFAULT ''",
		"follow_up_date TEXT DEFAULT ''",
		"rejection_reason TEXT DEFAULT ''",
		"round_notes TEXT DEFAULT ''",
		"min_tenth_percentage REAL DEFAULT 0.0",
		"min_twelfth_percentage REAL DEFAULT 0.0",
		"max_active_backlogs INTEGER DEFAULT -1",
		"allowed_degrees TEXT DEFAULT '[]'",
		"needs_reverify INTEGER DEFAULT 0",
	} {
		if _, err := d.Exec("ALTER TABLE placements ADD COLUMN " + col); err != nil &&
			!strings.Contains(strings.ToLower(err.Error()), "duplicate column name") {
			return err
		}
	}

	return nil
}
