package db

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"placement-tracker/internal/models"
)

// AssessmentAttemptStat summarizes a user's attempts for one MCQ assessment.
type AssessmentAttemptStat struct {
	BestScore float64
	MaxScore  float64
	Count     int
}

// GetPrepUserProgress returns aggregate counts of the user's prep activity in placements.db.
func (r *Repository) GetPrepUserProgress() (*models.PrepUserProgress, error) {
	out := &models.PrepUserProgress{}
	_ = r.db.QueryRow(`SELECT COUNT(*) FROM prep_mcq_attempts`).Scan(&out.MCQAttempts)
	_ = r.db.QueryRow(`SELECT COUNT(*) FROM prep_coding_progress WHERE status = 'solved'`).Scan(&out.CodingSolved)
	_ = r.db.QueryRow(`SELECT COUNT(*) FROM prep_coding_progress WHERE status IN ('attempted', 'solved')`).Scan(&out.CodingAttempted)
	_ = r.db.QueryRow(`SELECT COUNT(*) FROM prep_sql_progress WHERE status = 'solved'`).Scan(&out.SQLSolved)
	_ = r.db.QueryRow(`SELECT COUNT(*) FROM prep_lesson_progress WHERE completed = 1`).Scan(&out.LessonsCompleted)
	return out, nil
}

// SaveMCQAttempt inserts a completed MCQ attempt record into placements.db.
func (r *Repository) SaveMCQAttempt(a *models.MCQAttempt) error {
	if a == nil {
		return fmt.Errorf("nil attempt")
	}
	answers := string(a.Answers)
	if answers == "" {
		answers = "{}"
	}
	res, err := r.db.Exec(
		`INSERT INTO prep_mcq_attempts (
			assessment_id, mode, title, tag, total_questions,
			correct_count, wrong_count, skipped_count, score, max_score,
			duration_seconds, answers_json
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		a.AssessmentID, a.Mode, a.Title, a.Tag, a.TotalQuestions,
		a.CorrectCount, a.WrongCount, a.SkippedCount, a.Score, a.MaxScore,
		a.DurationSeconds, answers,
	)
	if err != nil {
		return err
	}
	if id, err := res.LastInsertId(); err == nil {
		a.ID = id
	}
	return nil
}

// ListMCQAttempts returns recent MCQ attempts, optionally filtered by assessment ID.
func (r *Repository) ListMCQAttempts(assessmentID int, limit int) ([]models.MCQAttempt, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	query := `SELECT id, assessment_id, mode, title, tag, total_questions,
		correct_count, wrong_count, skipped_count, score, max_score,
		duration_seconds, answers_json, created_at
		FROM prep_mcq_attempts`
	var args []any
	if assessmentID > 0 {
		query += ` WHERE assessment_id = ?`
		args = append(args, assessmentID)
	}
	query += ` ORDER BY created_at DESC, id DESC LIMIT ?`
	args = append(args, limit)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []models.MCQAttempt
	for rows.Next() {
		var a models.MCQAttempt
		var ansRaw string
		if err := rows.Scan(
			&a.ID, &a.AssessmentID, &a.Mode, &a.Title, &a.Tag, &a.TotalQuestions,
			&a.CorrectCount, &a.WrongCount, &a.SkippedCount, &a.Score, &a.MaxScore,
			&a.DurationSeconds, &ansRaw, &a.CreatedAt,
		); err != nil {
			return nil, err
		}
		if ansRaw != "" {
			a.Answers = json.RawMessage(ansRaw)
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// GetMCQAttemptStatsByAssessment aggregates best score and attempt count per assessment ID.
func (r *Repository) GetMCQAttemptStatsByAssessment() (map[int]AssessmentAttemptStat, error) {
	rows, err := r.db.Query(`
		SELECT assessment_id, MAX(score), MAX(max_score), COUNT(*)
		FROM prep_mcq_attempts
		WHERE assessment_id > 0
		GROUP BY assessment_id
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[int]AssessmentAttemptStat)
	for rows.Next() {
		var aid int
		var st AssessmentAttemptStat
		if err := rows.Scan(&aid, &st.BestScore, &st.MaxScore, &st.Count); err != nil {
			return nil, err
		}
		out[aid] = st
	}
	return out, rows.Err()
}

// UpsertCodingProgress saves or updates progress for one coding problem.
func (r *Repository) UpsertCodingProgress(p *models.CodingProgress) error {
	if p == nil || p.QuestionID <= 0 {
		return fmt.Errorf("invalid coding progress")
	}
	if p.Status == "" {
		p.Status = "unsolved"
	}
	bm := 0
	if p.Bookmarked {
		bm = 1
	}
	_, err := r.db.Exec(`
		INSERT INTO prep_coding_progress (
			question_id, status, language, code, passed_cases, total_cases, bookmarked, notes, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(question_id) DO UPDATE SET
			status = excluded.status,
			language = excluded.language,
			code = excluded.code,
			passed_cases = excluded.passed_cases,
			total_cases = excluded.total_cases,
			bookmarked = excluded.bookmarked,
			notes = excluded.notes,
			updated_at = CURRENT_TIMESTAMP
	`, p.QuestionID, p.Status, p.Language, p.Code, p.PassedCases, p.TotalCases, bm, p.Notes)
	return err
}

// GetCodingProgress returns saved progress for one coding problem, or nil if none.
func (r *Repository) GetCodingProgress(questionID int) (*models.CodingProgress, error) {
	var p models.CodingProgress
	var bm int
	err := r.db.QueryRow(`
		SELECT question_id, status, language, code, passed_cases, total_cases, bookmarked, notes, updated_at
		FROM prep_coding_progress WHERE question_id = ?
	`, questionID).Scan(
		&p.QuestionID, &p.Status, &p.Language, &p.Code, &p.PassedCases, &p.TotalCases, &bm, &p.Notes, &p.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	p.Bookmarked = bm != 0
	return &p, nil
}

// ListCodingProgressMap returns a map of question_id -> CodingProgress.
func (r *Repository) ListCodingProgressMap() (map[int]models.CodingProgress, error) {
	rows, err := r.db.Query(`
		SELECT question_id, status, language, passed_cases, total_cases, bookmarked, updated_at
		FROM prep_coding_progress
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[int]models.CodingProgress)
	for rows.Next() {
		var p models.CodingProgress
		var bm int
		if err := rows.Scan(&p.QuestionID, &p.Status, &p.Language, &p.PassedCases, &p.TotalCases, &bm, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.Bookmarked = bm != 0
		out[p.QuestionID] = p
	}
	return out, rows.Err()
}

// UpsertSQLProgress saves or updates progress for one SQL problem.
func (r *Repository) UpsertSQLProgress(p *models.SQLProgress) error {
	if p == nil || p.SQLQuestionID <= 0 {
		return fmt.Errorf("invalid sql progress")
	}
	if p.Status == "" {
		p.Status = "unsolved"
	}
	bm := 0
	if p.Bookmarked {
		bm = 1
	}
	_, err := r.db.Exec(`
		INSERT INTO prep_sql_progress (
			sql_question_id, status, query_text, bookmarked, notes, updated_at
		) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(sql_question_id) DO UPDATE SET
			status = excluded.status,
			query_text = excluded.query_text,
			bookmarked = excluded.bookmarked,
			notes = excluded.notes,
			updated_at = CURRENT_TIMESTAMP
	`, p.SQLQuestionID, p.Status, p.QueryText, bm, p.Notes)
	return err
}

// GetSQLProgress returns saved progress for one SQL problem, or nil if none.
func (r *Repository) GetSQLProgress(sqlID int) (*models.SQLProgress, error) {
	var p models.SQLProgress
	var bm int
	err := r.db.QueryRow(`
		SELECT sql_question_id, status, query_text, bookmarked, notes, updated_at
		FROM prep_sql_progress WHERE sql_question_id = ?
	`, sqlID).Scan(&p.SQLQuestionID, &p.Status, &p.QueryText, &bm, &p.Notes, &p.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	p.Bookmarked = bm != 0
	return &p, nil
}

// ListSQLProgressMap returns a map of sql_question_id -> SQLProgress.
func (r *Repository) ListSQLProgressMap() (map[int]models.SQLProgress, error) {
	rows, err := r.db.Query(`SELECT sql_question_id, status, bookmarked, updated_at FROM prep_sql_progress`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[int]models.SQLProgress)
	for rows.Next() {
		var p models.SQLProgress
		var bm int
		if err := rows.Scan(&p.SQLQuestionID, &p.Status, &bm, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.Bookmarked = bm != 0
		out[p.SQLQuestionID] = p
	}
	return out, rows.Err()
}

// UpsertLessonProgress saves or updates lesson completion, bookmark, and quiz best score.
func (r *Repository) UpsertLessonProgress(p *models.PrepLessonProgress) error {
	if p == nil || p.LessonID == "" {
		return fmt.Errorf("invalid lesson progress")
	}
	comp, bm := 0, 0
	if p.Completed {
		comp = 1
	}
	if p.Bookmarked {
		bm = 1
	}
	_, err := r.db.Exec(`
		INSERT INTO prep_lesson_progress (
			lesson_id, course_slug, completed, bookmarked, quiz_best_score, updated_at
		) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(lesson_id) DO UPDATE SET
			course_slug = CASE WHEN excluded.course_slug != '' THEN excluded.course_slug ELSE prep_lesson_progress.course_slug END,
			completed = excluded.completed,
			bookmarked = excluded.bookmarked,
			quiz_best_score = MAX(prep_lesson_progress.quiz_best_score, excluded.quiz_best_score),
			updated_at = CURRENT_TIMESTAMP
	`, p.LessonID, p.CourseSlug, comp, bm, p.QuizBestScore)
	return err
}

// ListLessonProgressByCourse returns lesson_id -> PrepLessonProgress for one course.
func (r *Repository) ListLessonProgressByCourse(courseSlug string) (map[string]models.PrepLessonProgress, error) {
	rows, err := r.db.Query(`
		SELECT lesson_id, course_slug, completed, bookmarked, quiz_best_score, updated_at
		FROM prep_lesson_progress
		WHERE course_slug = ?
	`, courseSlug)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[string]models.PrepLessonProgress)
	for rows.Next() {
		var p models.PrepLessonProgress
		var comp, bm int
		if err := rows.Scan(&p.LessonID, &p.CourseSlug, &comp, &bm, &p.QuizBestScore, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.Completed = comp != 0
		p.Bookmarked = bm != 0
		out[p.LessonID] = p
	}
	return out, rows.Err()
}

// ListCourseCompletedCounts returns completed lesson count per course slug.
func (r *Repository) ListCourseCompletedCounts() (map[string]int, error) {
	rows, err := r.db.Query(`
		SELECT course_slug, COUNT(*)
		FROM prep_lesson_progress
		WHERE completed = 1 AND course_slug != ''
		GROUP BY course_slug
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[string]int)
	for rows.Next() {
		var slug string
		var cnt int
		if err := rows.Scan(&slug, &cnt); err != nil {
			return nil, err
		}
		out[slug] = cnt
	}
	return out, rows.Err()
}
