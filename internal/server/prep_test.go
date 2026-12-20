package server

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"placement-tracker/internal/db"
	"placement-tracker/internal/models"

	_ "modernc.org/sqlite"
)

func seedTestPrepDBFile(t *testing.T, path string) {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open prep.db: %v", err)
	}
	defer conn.Close()

	_, err = conn.Exec(`
		CREATE TABLE prep_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
		CREATE TABLE assets (key TEXT PRIMARY KEY, mime TEXT NOT NULL, content BLOB NOT NULL);
		CREATE TABLE courses (slug TEXT PRIMARY KEY, course_id INTEGER, title TEXT, subtitle TEXT, description TEXT, category TEXT, difficulty TEXT, estimated_hours REAL, total_chapters INTEGER, total_lessons INTEGER, total_quizzes INTEGER, total_challenges INTEGER, tags_json TEXT);
		CREATE TABLE course_chapters (id TEXT PRIMARY KEY, course_slug TEXT, chapter_number INTEGER, title TEXT, description TEXT, lesson_count INTEGER);
		CREATE TABLE course_lessons (id TEXT PRIMARY KEY, course_slug TEXT, chapter_id TEXT, chapter_number INTEGER, chapter_title TEXT, lesson_number INTEGER, title TEXT, subtitle TEXT, pattern_tag TEXT, read_time_minutes INTEGER, asked_at_json TEXT, svg_keys_json TEXT, content_json TEXT);
		CREATE TABLE course_quizzes (id TEXT PRIMARY KEY, course_slug TEXT, chapter_id TEXT, chapter_title TEXT, title TEXT, subtitle TEXT, duration_minutes INTEGER, passing_score_pct INTEGER, questions_json TEXT);
		CREATE TABLE projects (id INTEGER PRIMARY KEY, title TEXT, short_desc_html TEXT, long_desc_html TEXT);
		CREATE TABLE mcq_tags (id INTEGER PRIMARY KEY, slug TEXT, name TEXT, raw_name TEXT, description TEXT, assessment_count INTEGER, question_count INTEGER);
		CREATE TABLE mcq_assessments (id INTEGER PRIMARY KEY, name TEXT, tag_name TEXT, category_name TEXT, complexity TEXT, duration_minutes INTEGER, is_negative_marking INTEGER, negative_weightage REAL, weightage INTEGER, is_featured INTEGER, company_slug TEXT, question_count INTEGER);
		CREATE TABLE mcq_questions (id INTEGER PRIMARY KEY, question_html TEXT, question_text TEXT, qtype TEXT, weightage INTEGER, options_json TEXT, correct_seqs_json TEXT, correct_option TEXT, answer_missing INTEGER, tags_json TEXT);
		CREATE TABLE mcq_assessment_questions (assessment_id INTEGER, seq INTEGER, question_id INTEGER, PRIMARY KEY (assessment_id, seq, question_id));
		CREATE TABLE mcq_question_tags (question_id INTEGER, tag_name TEXT, PRIMARY KEY (question_id, tag_name));
		CREATE TABLE coding_problems (id INTEGER PRIMARY KEY, title TEXT, description_html TEXT, description_text TEXT, constraints_html TEXT, examples_html TEXT, difficulty TEXT, tags_json TEXT, companies_json TEXT, driver_code_json TEXT, test_cases_json TEXT, test_case_count INTEGER);
		CREATE VIRTUAL TABLE coding_fts USING fts5(question_id UNINDEXED, title, tags, companies, description_text);
		CREATE TABLE coding_company_map (question_id INTEGER, company_slug TEXT, company_name TEXT, PRIMARY KEY (question_id, company_slug));
		CREATE TABLE sql_database_sets (id INTEGER PRIMARY KEY, name TEXT, display_name TEXT);
		CREATE TABLE sql_problems (id INTEGER PRIMARY KEY, title TEXT, details_text TEXT, database_name TEXT, difficulty TEXT, tags_json TEXT, assignment_titles_json TEXT);
		CREATE VIRTUAL TABLE sql_fts USING fts5(sql_id UNINDEXED, title, tags, details_text);
		CREATE TABLE companies (slug TEXT PRIMARY KEY, name TEXT, norm_key TEXT, description TEXT, about TEXT, is_curated INTEGER, coding_count INTEGER, curated_coding_sets_count INTEGER, curated_mcq_sets_count INTEGER);
		CREATE TABLE company_prep_sets (id TEXT PRIMARY KEY, company_slug TEXT, kind TEXT, external_id INTEGER, title TEXT, item_ids_json TEXT, item_count INTEGER);
		INSERT INTO prep_meta VALUES ('schema_version', '1'), ('built_at', '2026-12-19T00:00:00Z'), ('mcqs_count', '1');
		INSERT INTO assets VALUES ('svgs/test/a.svg', 'image/svg+xml', '<svg/>');
		INSERT INTO mcq_tags VALUES (1, 'dsa', 'DSA', 'DSA', '', 1, 1);
		INSERT INTO mcq_assessments VALUES (1, 'Set 1', 'DSA', 'DSA', 'Easy', 15, 0, 0, 10, 1, '', 1);
	`)
	if err != nil {
		t.Fatalf("seed prep.db: %v", err)
	}
}

func TestPrepRoutesAvailabilityAndAssets(t *testing.T) {
	dir := t.TempDir()
	database, err := db.Open(filepath.Join(dir, "placements.db"))
	if err != nil {
		t.Fatalf("open placements.db: %v", err)
	}
	defer database.Close()

	repo := db.NewRepository(database, dir)
	srv := NewServer(repo, filepath.Join(dir, "profile.json"), "127.0.0.1", 0)
	defer srv.Close()

	handler := srv.Handler()

	// Without prep.db -> available: false
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/prep/status", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/prep/status, got %d", rec.Code)
	}
	var st models.PrepStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil || st.Available {
		t.Fatalf("expected available=false, got %+v (err=%v)", st, err)
	}

	// Place prep.db dynamically and verify lazy open + asset serving
	seedTestPrepDBFile(t, filepath.Join(dir, "prep.db"))

	rec2 := httptest.NewRecorder()
	handler.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/api/prep/status", nil))
	if err := json.Unmarshal(rec2.Body.Bytes(), &st); err != nil || !st.Available {
		t.Fatalf("expected available=true after placing prep.db, got %+v (err=%v)", st, err)
	}

	recAsset := httptest.NewRecorder()
	handler.ServeHTTP(recAsset, httptest.NewRequest(http.MethodGet, "/api/prep/assets/svgs/test/a.svg", nil))
	if recAsset.Code != http.StatusOK || recAsset.Body.String() != "<svg/>" {
		t.Fatalf("unexpected asset response: code=%d body=%q", recAsset.Code, recAsset.Body.String())
	}

	recRuntimes := httptest.NewRecorder()
	handler.ServeHTTP(recRuntimes, httptest.NewRequest(http.MethodGet, "/api/prep/runtimes", nil))
	if recRuntimes.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/prep/runtimes, got %d", recRuntimes.Code)
	}
}
