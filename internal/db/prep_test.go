package db

import (
	"database/sql"
	"encoding/json"
	"path/filepath"
	"testing"

	"placement-tracker/internal/models"

	_ "modernc.org/sqlite"
)

func createTestPrepDB(t *testing.T, path string) {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open test prep.db: %v", err)
	}
	defer conn.Close()

	schema := `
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
	`
	if _, err := conn.Exec(schema); err != nil {
		t.Fatalf("create schema: %v", err)
	}

	_, err = conn.Exec(`
		INSERT INTO prep_meta (key, value) VALUES
			('schema_version', '1'),
			('built_at', '2026-12-19T00:00:00Z'),
			('mcqs_count', '1'),
			('coding_count', '1');
		INSERT INTO assets (key, mime, content) VALUES ('svgs/demo/one.svg', 'image/svg+xml', '<svg></svg>');
		INSERT INTO mcq_tags (id, slug, name, raw_name, description, assessment_count, question_count) VALUES (1, 'dsa', 'DSA', 'DSA', 'DSA questions', 1, 1);
		INSERT INTO mcq_assessments (id, name, tag_name, category_name, complexity, duration_minutes, is_negative_marking, negative_weightage, weightage, is_featured, company_slug, question_count)
		VALUES (10, 'DSA Set 1', 'DSA', 'DSA Basics', 'Easy', 20, 1, 0.25, 20, 1, 'amazon', 1);
		INSERT INTO mcq_questions (id, question_html, question_text, qtype, weightage, options_json, correct_seqs_json, correct_option, answer_missing, tags_json)
		VALUES (100, '<p>Time complexity of binary search?</p>', 'Time complexity of binary search?', 'single', 1, '[{"seq":1,"text":"O(log n)","isCorrect":1},{"seq":2,"text":"O(n)","isCorrect":0}]', '[1]', 'O(log n)', 0, '["DSA"]');
		INSERT INTO mcq_assessment_questions (assessment_id, seq, question_id) VALUES (10, 1, 100);
		INSERT INTO mcq_question_tags (question_id, tag_name) VALUES (100, 'DSA');
		INSERT INTO coding_problems (id, title, description_html, description_text, constraints_html, examples_html, difficulty, tags_json, companies_json, driver_code_json, test_cases_json, test_case_count)
		VALUES (61, 'Two Sum', '<p>Find pair</p>', 'Find pair', '', '', 'Easy', '["Array"]', '["Amazon"]', '{"python":"print(input())"}', '[{"id":1,"name":"Case 1","input":"hello","output":"hello","hidden":false}]', 1);
		INSERT INTO coding_fts (question_id, title, tags, companies, description_text) VALUES (61, 'Two Sum', 'Array', 'Amazon', 'Find pair');
		INSERT INTO coding_company_map (question_id, company_slug, company_name) VALUES (61, 'amazon', 'Amazon');
		INSERT INTO companies (slug, name, norm_key, description, about, is_curated, coding_count, curated_coding_sets_count, curated_mcq_sets_count)
		VALUES ('amazon', 'Amazon', 'amazon', 'Amazon prep', '', 1, 1, 1, 1);
	`)
	if err != nil {
		t.Fatalf("seed prep.db: %v", err)
	}
}

func TestPrepStoreAndProgress(t *testing.T) {
	dir := t.TempDir()
	prepPath := filepath.Join(dir, "prep.db")

	// Missing prep.db should return nil, nil cleanly.
	missing, err := OpenPrepStore(prepPath)
	if err != nil || missing != nil {
		t.Fatalf("expected nil, nil for missing prep.db, got %v, %v", missing, err)
	}

	createTestPrepDB(t, prepPath)
	st, err := OpenPrepStore(prepPath)
	if err != nil || st == nil {
		t.Fatalf("OpenPrepStore failed: %v", err)
	}
	defer st.Close()

	// Validate integrity helper
	status, err := ValidatePrepDB(prepPath)
	if err != nil || !status.Available || status.Counts["mcqs"] != 1 {
		t.Fatalf("unexpected ValidatePrepDB result: %+v, err=%v", status, err)
	}

	// Company match normalization
	matched, err := st.MatchCompany("Amazon India Pvt. Ltd.")
	if err != nil || matched == nil || matched.Slug != "amazon" {
		t.Fatalf("expected MatchCompany to resolve amazon, got %+v (err=%v)", matched, err)
	}

	// FTS5 coding query
	coding, total, err := st.ListCodingProblems("Two", "", "", "", "", 10, 0, nil)
	if err != nil || total != 1 || len(coding) != 1 || coding[0].ID != 61 {
		t.Fatalf("expected coding FTS5 match, got len=%d total=%d err=%v", len(coding), total, err)
	}

	// Progress stored separately in placements.db
	mainDB, err := Open(filepath.Join(dir, "placements.db"))
	if err != nil {
		t.Fatalf("open placements.db: %v", err)
	}
	defer mainDB.Close()
	repo := NewRepository(mainDB, dir)

	if err := repo.SaveMCQAttempt(&models.MCQAttempt{
		AssessmentID:   10,
		Mode:           "exam",
		Title:          "DSA Set 1",
		Tag:            "DSA",
		TotalQuestions: 1,
		CorrectCount:   1,
		Score:          1,
		MaxScore:       1,
		Answers:        json.RawMessage(`{"100":[1]}`),
	}); err != nil {
		t.Fatalf("SaveMCQAttempt: %v", err)
	}

	if err := repo.UpsertCodingProgress(&models.CodingProgress{
		QuestionID:  61,
		Status:      "solved",
		Language:    "python",
		Code:        "print(input())",
		PassedCases: 1,
		TotalCases:  1,
		Bookmarked:  true,
	}); err != nil {
		t.Fatalf("UpsertCodingProgress: %v", err)
	}

	agg, err := repo.GetPrepUserProgress()
	if err != nil || agg.MCQAttempts != 1 || agg.CodingSolved != 1 {
		t.Fatalf("unexpected GetPrepUserProgress: %+v, err=%v", agg, err)
	}
}
