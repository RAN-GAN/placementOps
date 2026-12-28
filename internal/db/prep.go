package db

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"

	"placement-tracker/internal/models"

	_ "modernc.org/sqlite"
)

// PrepStore provides read-only access to the optional prep.db content pack.
type PrepStore struct {
	db   *sql.DB
	path string
}

var companySuffixRe = regexp.MustCompile(`\b(pvt|ltd|inc|corp|co|llc|llp|limited|private|india|technologies|tech|solutions|services)\b`)
var nonAlnumRe = regexp.MustCompile(`[^a-z0-9]+`)

// NormalizeCompanyKey strips legal suffixes and punctuation for company matching.
func NormalizeCompanyKey(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = companySuffixRe.ReplaceAllString(s, " ")
	return nonAlnumRe.ReplaceAllString(s, "")
}

// OpenPrepStore opens prep.db in read-only mode if it exists on disk.
// Returns (nil, nil) if the file does not exist.
func OpenPrepStore(dbPath string) (*PrepStore, error) {
	if _, err := os.Stat(dbPath); os.IsNotExist(err) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}

	dsn := fmt.Sprintf("file:%s?mode=ro&_pragma=query_only(ON)&_pragma=busy_timeout(3000)", dbPath)
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open prep.db: %w", err)
	}
	if err := conn.Ping(); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("ping prep.db: %w", err)
	}

	var ver string
	if err := conn.QueryRow(`SELECT value FROM prep_meta WHERE key = 'schema_version'`).Scan(&ver); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("invalid prep.db schema (missing prep_meta): %w", err)
	}

	return &PrepStore{db: conn, path: dbPath}, nil
}

// ValidatePrepDB verifies integrity and schema of a candidate prep.db file.
func ValidatePrepDB(dbPath string) (*models.PrepStatus, error) {
	store, err := OpenPrepStore(dbPath)
	if err != nil {
		return nil, err
	}
	if store == nil {
		return nil, fmt.Errorf("file does not exist: %s", dbPath)
	}
	defer store.Close()

	var check string
	if err := store.db.QueryRow(`PRAGMA quick_check`).Scan(&check); err != nil {
		return nil, fmt.Errorf("sqlite integrity check failed: %w", err)
	}
	if strings.ToLower(check) != "ok" {
		return nil, fmt.Errorf("sqlite integrity check returned: %s", check)
	}
	return store.Status(nil)
}

func (p *PrepStore) Close() error {
	if p == nil || p.db == nil {
		return nil
	}
	return p.db.Close()
}

func (p *PrepStore) Path() string {
	if p == nil {
		return ""
	}
	return p.path
}

// Status returns manifest metadata and optional user progress counts.
func (p *PrepStore) Status(repo *Repository) (*models.PrepStatus, error) {
	if p == nil {
		return &models.PrepStatus{Available: false}, nil
	}
	rows, err := p.db.Query(`SELECT key, value FROM prep_meta`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	status := &models.PrepStatus{
		Available: true,
		DBPath:    p.path,
		Counts:    make(map[string]int),
	}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		switch k {
		case "schema_version":
			status.SchemaVersion = v
		case "built_at":
			status.BuiltAt = v
		default:
			if strings.HasSuffix(k, "_count") {
				if n, err := strconv.Atoi(v); err == nil {
					status.Counts[strings.TrimSuffix(k, "_count")] = n
				}
			}
		}
	}
	if repo != nil {
		if prog, err := repo.GetPrepUserProgress(); err == nil {
			status.UserProgressSummary = prog
		}
	}
	return status, rows.Err()
}

// GetAsset returns an embedded asset blob and mime type from prep.db.
func (p *PrepStore) GetAsset(key string) ([]byte, string, error) {
	if p == nil {
		return nil, "", sql.ErrNoRows
	}
	clean := strings.TrimPrefix(strings.TrimSpace(key), "/")
	var mime string
	var content []byte
	err := p.db.QueryRow(`SELECT mime, content FROM assets WHERE key = ?`, clean).Scan(&mime, &content)
	if err != nil {
		return nil, "", err
	}
	return content, mime, nil
}

// ListMCQTags returns all MCQ tags ordered by assessment count then question count.
func (p *PrepStore) ListMCQTags() ([]models.MCQTag, error) {
	rows, err := p.db.Query(`
		SELECT id, slug, name, description, assessment_count, question_count
		FROM mcq_tags
		ORDER BY assessment_count DESC, question_count DESC, name ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []models.MCQTag
	for rows.Next() {
		var t models.MCQTag
		if err := rows.Scan(&t.ID, &t.Slug, &t.Name, &t.Description, &t.AssessmentCount, &t.QuestionCount); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// ListMCQAssessments queries MCQ assessments with optional filters and pagination.
func (p *PrepStore) ListMCQAssessments(tag, q, companySlug string, featuredOnly bool, limit, offset int, stats map[int]AssessmentAttemptStat) ([]models.MCQAssessment, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	if offset < 0 {
		offset = 0
	}

	var where []string
	var args []any
	if tag != "" && strings.ToLower(tag) != "all" {
		where = append(where, `tag_name = ?`)
		args = append(args, tag)
	}
	if companySlug != "" {
		where = append(where, `company_slug = ?`)
		args = append(args, companySlug)
	}
	if featuredOnly {
		where = append(where, `is_featured = 1`)
	}
	if q != "" {
		like := "%" + strings.TrimSpace(q) + "%"
		where = append(where, `(name LIKE ? OR category_name LIKE ? OR tag_name LIKE ?)`)
		args = append(args, like, like, like)
	}

	whereSQL := ""
	if len(where) > 0 {
		whereSQL = " WHERE " + strings.Join(where, " AND ")
	}

	var total int
	if err := p.db.QueryRow(`SELECT COUNT(*) FROM mcq_assessments`+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	query := `SELECT id, name, tag_name, category_name, complexity, duration_minutes,
		is_negative_marking, negative_weightage, weightage, is_featured, company_slug, question_count
		FROM mcq_assessments` + whereSQL + ` ORDER BY is_featured DESC, id ASC LIMIT ? OFFSET ?`
	qArgs := append(append([]any{}, args...), limit, offset)
	rows, err := p.db.Query(query, qArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var out []models.MCQAssessment
	for rows.Next() {
		var a models.MCQAssessment
		var neg, feat int
		if err := rows.Scan(
			&a.ID, &a.Name, &a.TagName, &a.CategoryName, &a.Complexity, &a.DurationMinutes,
			&neg, &a.NegativeWeightage, &a.Weightage, &feat, &a.CompanySlug, &a.QuestionCount,
		); err != nil {
			return nil, 0, err
		}
		a.IsNegativeMarking = neg != 0
		a.IsFeatured = feat != 0
		if st, ok := stats[a.ID]; ok {
			best := st.BestScore
			mx := st.MaxScore
			cnt := st.Count
			a.BestScore = &best
			a.MaxScore = &mx
			a.AttemptsCount = cnt
		}
		out = append(out, a)
	}
	return out, total, rows.Err()
}

// GetMCQAssessment loads one assessment and all its ordered questions.
func (p *PrepStore) GetMCQAssessment(id int) (*models.MCQAssessment, []models.MCQQuestion, error) {
	var a models.MCQAssessment
	var neg, feat int
	err := p.db.QueryRow(`
		SELECT id, name, tag_name, category_name, complexity, duration_minutes,
			is_negative_marking, negative_weightage, weightage, is_featured, company_slug, question_count
		FROM mcq_assessments WHERE id = ?
	`, id).Scan(
		&a.ID, &a.Name, &a.TagName, &a.CategoryName, &a.Complexity, &a.DurationMinutes,
		&neg, &a.NegativeWeightage, &a.Weightage, &feat, &a.CompanySlug, &a.QuestionCount,
	)
	if err != nil {
		return nil, nil, err
	}
	a.IsNegativeMarking = neg != 0
	a.IsFeatured = feat != 0

	rows, err := p.db.Query(`
		SELECT q.id, q.question_html, q.question_text, q.qtype, q.weightage,
			q.options_json, q.correct_seqs_json, q.correct_option, q.answer_missing, q.tags_json
		FROM mcq_assessment_questions maq
		JOIN mcq_questions q ON q.id = maq.question_id
		WHERE maq.assessment_id = ?
		ORDER BY maq.seq ASC
	`, id)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	questions, err := scanMCQQuestions(rows)
	if err != nil {
		return nil, nil, err
	}
	return &a, questions, nil
}

// ListMCQQuestionsByTag returns questions matching a tag (for custom topic drills).
func (p *PrepStore) ListMCQQuestionsByTag(tag, q string, limit, offset int, shuffle bool) ([]models.MCQQuestion, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}

	var where []string
	var args []any
	join := ""
	if tag != "" && strings.ToLower(tag) != "all" {
		join = " JOIN mcq_question_tags qt ON qt.question_id = q.id "
		where = append(where, "qt.tag_name = ?")
		args = append(args, tag)
	}
	where = append(where, "q.answer_missing = 0")
	if q != "" {
		where = append(where, "q.question_text LIKE ?")
		args = append(args, "%"+strings.TrimSpace(q)+"%")
	}
	whereSQL := " WHERE " + strings.Join(where, " AND ")

	var total int
	if err := p.db.QueryRow(`SELECT COUNT(DISTINCT q.id) FROM mcq_questions q`+join+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	orderBy := "q.id ASC"
	if shuffle {
		orderBy = "RANDOM()"
	}
	query := `SELECT DISTINCT q.id, q.question_html, q.question_text, q.qtype, q.weightage,
		q.options_json, q.correct_seqs_json, q.correct_option, q.answer_missing, q.tags_json
		FROM mcq_questions q` + join + whereSQL + ` ORDER BY ` + orderBy + ` LIMIT ? OFFSET ?`
	qArgs := append(append([]any{}, args...), limit, offset)
	rows, err := p.db.Query(query, qArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	qs, err := scanMCQQuestions(rows)
	return qs, total, err
}

func scanMCQQuestions(rows *sql.Rows) ([]models.MCQQuestion, error) {
	var out []models.MCQQuestion
	for rows.Next() {
		var q models.MCQQuestion
		var optsJSON, corrJSON, tagsJSON string
		var missing int
		if err := rows.Scan(
			&q.ID, &q.QuestionHTML, &q.QuestionText, &q.Type, &q.Weightage,
			&optsJSON, &corrJSON, &q.CorrectOption, &missing, &tagsJSON,
		); err != nil {
			return nil, err
		}
		q.AnswerMissing = missing != 0
		_ = json.Unmarshal([]byte(optsJSON), &q.Options)
		_ = json.Unmarshal([]byte(corrJSON), &q.CorrectSeqs)
		_ = json.Unmarshal([]byte(tagsJSON), &q.Tags)
		out = append(out, q)
	}
	return out, rows.Err()
}

// ListCodingProblems queries coding problems using optional FTS5 search, difficulty, tag, and company filters.
func (p *PrepStore) ListCodingProblems(q, difficulty, tag, companySlug, statusFilter string, limit, offset int, progMap map[int]models.CodingProgress) ([]models.CodingProblemSummary, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	if offset < 0 {
		offset = 0
	}

	var joins []string
	var where []string
	var args []any

	if q != "" {
		ftsQuery := buildFTSQuery(q)
		if ftsQuery != "" {
			joins = append(joins, "JOIN coding_fts f ON f.question_id = cp.id")
			where = append(where, "coding_fts MATCH ?")
			args = append(args, ftsQuery)
		} else {
			like := "%" + strings.TrimSpace(q) + "%"
			where = append(where, "cp.title LIKE ?")
			args = append(args, like)
		}
	}
	if difficulty != "" && strings.ToLower(difficulty) != "all" {
		where = append(where, "LOWER(cp.difficulty) = ?")
		args = append(args, strings.ToLower(difficulty))
	}
	if tag != "" && strings.ToLower(tag) != "all" {
		where = append(where, `cp.tags_json LIKE ?`)
		args = append(args, `%"`+strings.ReplaceAll(tag, `"`, ``)+`"%`)
	}
	if companySlug != "" && strings.ToLower(companySlug) != "all" {
		joins = append(joins, "JOIN coding_company_map ccm ON ccm.question_id = cp.id")
		where = append(where, "ccm.company_slug = ?")
		args = append(args, companySlug)
	}

	joinSQL := ""
	if len(joins) > 0 {
		joinSQL = " " + strings.Join(joins, " ")
	}
	whereSQL := ""
	if len(where) > 0 {
		whereSQL = " WHERE " + strings.Join(where, " AND ")
	}

	// If filtering by user status ('solved', 'attempted', 'bookmarked'), filter in Go so placements.db stays decoupled.
	if statusFilter != "" && statusFilter != "all" {
		query := `SELECT cp.id, cp.title, cp.difficulty, cp.tags_json, cp.companies_json, cp.test_case_count
			FROM coding_problems cp` + joinSQL + whereSQL + ` ORDER BY cp.id ASC`
		rows, err := p.db.Query(query, args...)
		if err != nil {
			return nil, 0, err
		}
		defer rows.Close()

		var matched []models.CodingProblemSummary
		for rows.Next() {
			var s models.CodingProblemSummary
			var tagsJSON, compJSON string
			if err := rows.Scan(&s.ID, &s.Title, &s.Difficulty, &tagsJSON, &compJSON, &s.TestCaseCount); err != nil {
				return nil, 0, err
			}
			_ = json.Unmarshal([]byte(tagsJSON), &s.Tags)
			_ = json.Unmarshal([]byte(compJSON), &s.Companies)
			if pr, ok := progMap[s.ID]; ok {
				s.UserStatus = pr.Status
				s.Bookmarked = pr.Bookmarked
			} else {
				s.UserStatus = "unsolved"
			}
			switch statusFilter {
			case "solved":
				if s.UserStatus != "solved" {
					continue
				}
			case "attempted":
				if s.UserStatus != "attempted" {
					continue
				}
			case "bookmarked":
				if !s.Bookmarked {
					continue
				}
			case "unsolved":
				if s.UserStatus == "solved" {
					continue
				}
			}
			matched = append(matched, s)
		}
		if err := rows.Err(); err != nil {
			return nil, 0, err
		}
		total := len(matched)
		if offset >= total {
			return []models.CodingProblemSummary{}, total, nil
		}
		end := offset + limit
		if end > total {
			end = total
		}
		return matched[offset:end], total, nil
	}

	var total int
	if err := p.db.QueryRow(`SELECT COUNT(*) FROM coding_problems cp`+joinSQL+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	query := `SELECT cp.id, cp.title, cp.difficulty, cp.tags_json, cp.companies_json, cp.test_case_count
		FROM coding_problems cp` + joinSQL + whereSQL + ` ORDER BY cp.id ASC LIMIT ? OFFSET ?`
	qArgs := append(append([]any{}, args...), limit, offset)
	rows, err := p.db.Query(query, qArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var out []models.CodingProblemSummary
	for rows.Next() {
		var s models.CodingProblemSummary
		var tagsJSON, compJSON string
		if err := rows.Scan(&s.ID, &s.Title, &s.Difficulty, &tagsJSON, &compJSON, &s.TestCaseCount); err != nil {
			return nil, 0, err
		}
		_ = json.Unmarshal([]byte(tagsJSON), &s.Tags)
		_ = json.Unmarshal([]byte(compJSON), &s.Companies)
		if pr, ok := progMap[s.ID]; ok {
			s.UserStatus = pr.Status
			s.Bookmarked = pr.Bookmarked
		} else {
			s.UserStatus = "unsolved"
		}
		out = append(out, s)
	}
	return out, total, rows.Err()
}

// ListCodingFilterMeta returns distinct topic tags and companies available in coding_problems.
func (p *PrepStore) ListCodingFilterMeta() ([]string, []models.PrepCompany, error) {
	rows, err := p.db.Query(`SELECT tags_json FROM coding_problems WHERE tags_json != '[]'`)
	if err != nil {
		return nil, nil, err
	}
	tagCounts := make(map[string]int)
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err == nil {
			var tags []string
			if json.Unmarshal([]byte(raw), &tags) == nil {
				for _, t := range tags {
					tagCounts[t]++
				}
			}
		}
	}
	_ = rows.Close()

	type kv struct {
		k string
		v int
	}
	var pairs []kv
	for k, v := range tagCounts {
		pairs = append(pairs, kv{k, v})
	}
	// simple sort by count desc then name
	for i := 0; i < len(pairs); i++ {
		for j := i + 1; j < len(pairs); j++ {
			if pairs[j].v > pairs[i].v || (pairs[j].v == pairs[i].v && pairs[j].k < pairs[i].k) {
				pairs[i], pairs[j] = pairs[j], pairs[i]
			}
		}
	}
	tags := make([]string, 0, len(pairs))
	for _, pr := range pairs {
		tags = append(tags, pr.k)
	}

	companies, err := p.ListCompanies("", false)
	return tags, companies, err
}

// GetCodingProblem loads a full coding problem including driver code and test cases.
func (p *PrepStore) GetCodingProblem(id int) (*models.CodingProblem, error) {
	var out models.CodingProblem
	var tagsJSON, compJSON, driversJSON, testsJSON string
	err := p.db.QueryRow(`
		SELECT id, title, description_html, description_text, constraints_html, examples_html,
			difficulty, tags_json, companies_json, driver_code_json, test_cases_json, test_case_count
		FROM coding_problems WHERE id = ?
	`, id).Scan(
		&out.ID, &out.Title, &out.DescriptionHTML, &out.DescriptionText, &out.ConstraintsHTML, &out.ExamplesHTML,
		&out.Difficulty, &tagsJSON, &compJSON, &driversJSON, &testsJSON, &out.TestCaseCount,
	)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(tagsJSON), &out.Tags)
	_ = json.Unmarshal([]byte(compJSON), &out.Companies)
	_ = json.Unmarshal([]byte(driversJSON), &out.DriverCode)
	_ = json.Unmarshal([]byte(testsJSON), &out.TestCases)
	if out.DriverCode == nil {
		out.DriverCode = map[string]string{}
	}
	return &out, nil
}

// ListSQLProblems queries SQL problems with search, difficulty, and tag filters.
func (p *PrepStore) ListSQLProblems(q, difficulty, tag string, limit, offset int, progMap map[int]models.SQLProgress) ([]models.SQLProblem, int, []string, error) {
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	if offset < 0 {
		offset = 0
	}

	var joins []string
	var where []string
	var args []any

	if q != "" {
		fts := buildFTSQuery(q)
		if fts != "" {
			joins = append(joins, "JOIN sql_fts f ON f.sql_id = sp.id")
			where = append(where, "sql_fts MATCH ?")
			args = append(args, fts)
		} else {
			where = append(where, "sp.title LIKE ?")
			args = append(args, "%"+strings.TrimSpace(q)+"%")
		}
	}
	if difficulty != "" && strings.ToLower(difficulty) != "all" {
		where = append(where, "LOWER(sp.difficulty) = ?")
		args = append(args, strings.ToLower(difficulty))
	}
	if tag != "" && strings.ToLower(tag) != "all" {
		where = append(where, "sp.tags_json LIKE ?")
		args = append(args, `%"`+strings.ReplaceAll(tag, `"`, ``)+`"%`)
	}

	joinSQL := ""
	if len(joins) > 0 {
		joinSQL = " " + strings.Join(joins, " ")
	}
	whereSQL := ""
	if len(where) > 0 {
		whereSQL = " WHERE " + strings.Join(where, " AND ")
	}

	var total int
	if err := p.db.QueryRow(`SELECT COUNT(*) FROM sql_problems sp`+joinSQL+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, nil, err
	}

	query := `SELECT sp.id, sp.title, sp.details_text, sp.database_name, sp.difficulty, sp.tags_json, sp.assignment_titles_json
		FROM sql_problems sp` + joinSQL + whereSQL + ` ORDER BY sp.id ASC LIMIT ? OFFSET ?`
	qArgs := append(append([]any{}, args...), limit, offset)
	rows, err := p.db.Query(query, qArgs...)
	if err != nil {
		return nil, 0, nil, err
	}
	defer rows.Close()

	var out []models.SQLProblem
	for rows.Next() {
		var sp models.SQLProblem
		var tagsJSON, assignJSON string
		if err := rows.Scan(&sp.ID, &sp.Title, &sp.DetailsText, &sp.DatabaseName, &sp.Difficulty, &tagsJSON, &assignJSON); err != nil {
			return nil, 0, nil, err
		}
		_ = json.Unmarshal([]byte(tagsJSON), &sp.Tags)
		_ = json.Unmarshal([]byte(assignJSON), &sp.AssignmentTitles)
		if pr, ok := progMap[sp.ID]; ok {
			sp.UserStatus = pr.Status
			sp.Bookmarked = pr.Bookmarked
		} else {
			sp.UserStatus = "unsolved"
		}
		out = append(out, sp)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, nil, err
	}

	// Collect SQL tags
	tagSet := make(map[string]struct{})
	tRows, err := p.db.Query(`SELECT tags_json FROM sql_problems WHERE tags_json != '[]'`)
	if err == nil {
		for tRows.Next() {
			var raw string
			if tRows.Scan(&raw) == nil {
				var ts []string
				if json.Unmarshal([]byte(raw), &ts) == nil {
					for _, t := range ts {
						tagSet[t] = struct{}{}
					}
				}
			}
		}
		_ = tRows.Close()
	}
	var allTags []string
	for t := range tagSet {
		allTags = append(allTags, t)
	}
	for i := 0; i < len(allTags); i++ {
		for j := i + 1; j < len(allTags); j++ {
			if allTags[j] < allTags[i] {
				allTags[i], allTags[j] = allTags[j], allTags[i]
			}
		}
	}

	return out, total, allTags, nil
}

// GetSQLProblem loads one SQL problem by ID.
func (p *PrepStore) GetSQLProblem(id int) (*models.SQLProblem, error) {
	var sp models.SQLProblem
	var tagsJSON, assignJSON string
	err := p.db.QueryRow(`
		SELECT id, title, details_text, database_name, difficulty, tags_json, assignment_titles_json
		FROM sql_problems WHERE id = ?
	`, id).Scan(&sp.ID, &sp.Title, &sp.DetailsText, &sp.DatabaseName, &sp.Difficulty, &tagsJSON, &assignJSON)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(tagsJSON), &sp.Tags)
	_ = json.Unmarshal([]byte(assignJSON), &sp.AssignmentTitles)
	return &sp, nil
}

// ListCourses returns all courses with optional category/search filter and completed counts.
func (p *PrepStore) ListCourses(category, q string, completedCounts map[string]int) ([]models.PrepCourse, []string, error) {
	catRows, err := p.db.Query(`SELECT DISTINCT category FROM courses WHERE category != '' ORDER BY category ASC`)
	var categories []string
	if err == nil {
		for catRows.Next() {
			var c string
			if catRows.Scan(&c) == nil {
				categories = append(categories, c)
			}
		}
		_ = catRows.Close()
	}

	var where []string
	var args []any
	if category != "" && strings.ToLower(category) != "all" {
		where = append(where, "category = ?")
		args = append(args, category)
	}
	if q != "" {
		like := "%" + strings.TrimSpace(q) + "%"
		where = append(where, "(title LIKE ? OR subtitle LIKE ? OR category LIKE ? OR tags_json LIKE ?)")
		args = append(args, like, like, like, like)
	}
	whereSQL := ""
	if len(where) > 0 {
		whereSQL = " WHERE " + strings.Join(where, " AND ")
	}

	rows, err := p.db.Query(`
		SELECT slug, course_id, title, subtitle, description, category, difficulty,
			estimated_hours, total_chapters, total_lessons, total_quizzes, total_challenges, tags_json
		FROM courses`+whereSQL+` ORDER BY course_id ASC, title ASC
	`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	var out []models.PrepCourse
	for rows.Next() {
		var c models.PrepCourse
		var tagsJSON string
		if err := rows.Scan(
			&c.Slug, &c.CourseID, &c.Title, &c.Subtitle, &c.Description, &c.Category, &c.Difficulty,
			&c.EstimatedHours, &c.TotalChapters, &c.TotalLessons, &c.TotalQuizzes, &c.TotalChallenges, &tagsJSON,
		); err != nil {
			return nil, nil, err
		}
		_ = json.Unmarshal([]byte(tagsJSON), &c.Tags)
		c.CompletedCount = completedCounts[c.Slug]
		out = append(out, c)
	}
	return out, categories, rows.Err()
}

// GetCourse returns course metadata plus ordered chapters, lesson stubs, and chapter quiz stubs.
func (p *PrepStore) GetCourse(slug string, progress map[string]models.PrepLessonProgress) (*models.PrepCourse, []models.PrepChapter, error) {
	var c models.PrepCourse
	var tagsJSON string
	err := p.db.QueryRow(`
		SELECT slug, course_id, title, subtitle, description, category, difficulty,
			estimated_hours, total_chapters, total_lessons, total_quizzes, total_challenges, tags_json
		FROM courses WHERE slug = ?
	`, slug).Scan(
		&c.Slug, &c.CourseID, &c.Title, &c.Subtitle, &c.Description, &c.Category, &c.Difficulty,
		&c.EstimatedHours, &c.TotalChapters, &c.TotalLessons, &c.TotalQuizzes, &c.TotalChallenges, &tagsJSON,
	)
	if err != nil {
		return nil, nil, err
	}
	_ = json.Unmarshal([]byte(tagsJSON), &c.Tags)

	chRows, err := p.db.Query(`
		SELECT id, course_slug, chapter_number, title, description, lesson_count
		FROM course_chapters WHERE course_slug = ? ORDER BY chapter_number ASC
	`, slug)
	if err != nil {
		return nil, nil, err
	}
	var chapters []models.PrepChapter
	chIndex := make(map[string]int)
	for chRows.Next() {
		var ch models.PrepChapter
		if err := chRows.Scan(&ch.ID, &ch.CourseSlug, &ch.ChapterNumber, &ch.Title, &ch.Description, &ch.LessonCount); err != nil {
			_ = chRows.Close()
			return nil, nil, err
		}
		chIndex[ch.ID] = len(chapters)
		chapters = append(chapters, ch)
	}
	_ = chRows.Close()

	lRows, err := p.db.Query(`
		SELECT id, chapter_id, chapter_number, lesson_number, title, subtitle, pattern_tag, read_time_minutes, asked_at_json
		FROM course_lessons WHERE course_slug = ? ORDER BY chapter_number ASC, lesson_number ASC
	`, slug)
	if err != nil {
		return nil, nil, err
	}
	for lRows.Next() {
		var l models.PrepLessonStub
		var askedJSON string
		if err := lRows.Scan(
			&l.ID, &l.ChapterID, &l.ChapterNumber, &l.LessonNumber,
			&l.Title, &l.Subtitle, &l.PatternTag, &l.ReadTimeMinutes, &askedJSON,
		); err != nil {
			_ = lRows.Close()
			return nil, nil, err
		}
		_ = json.Unmarshal([]byte(askedJSON), &l.AskedAt)
		if pr, ok := progress[l.ID]; ok {
			l.Completed = pr.Completed
			l.Bookmarked = pr.Bookmarked
			if pr.Completed {
				c.CompletedCount++
			}
		}
		if idx, ok := chIndex[l.ChapterID]; ok {
			chapters[idx].Lessons = append(chapters[idx].Lessons, l)
		}
	}
	_ = lRows.Close()

	qRows, err := p.db.Query(`
		SELECT id, course_slug, chapter_id, chapter_title, title, subtitle, duration_minutes, passing_score_pct, questions_json
		FROM course_quizzes WHERE course_slug = ?
	`, slug)
	if err == nil {
		for qRows.Next() {
			var qz models.PrepChapterQuiz
			var qsRaw string
			if err := qRows.Scan(
				&qz.ID, &qz.CourseSlug, &qz.ChapterID, &qz.ChapterTitle, &qz.Title, &qz.Subtitle,
				&qz.DurationMinutes, &qz.PassingScorePct, &qsRaw,
			); err == nil {
				var arr []any
				if json.Unmarshal([]byte(qsRaw), &arr) == nil {
					qz.QuestionCount = len(arr)
				}
				if idx, ok := chIndex[qz.ChapterID]; ok {
					qzCopy := qz
					chapters[idx].Quiz = &qzCopy
				}
			}
		}
		_ = qRows.Close()
	}

	return &c, chapters, nil
}

// GetLesson returns the full structured lesson payload.
func (p *PrepStore) GetLesson(id string) (*models.PrepLesson, error) {
	var l models.PrepLesson
	var askedJSON, svgJSON, contentRaw string
	err := p.db.QueryRow(`
		SELECT id, course_slug, chapter_id, chapter_number, chapter_title, lesson_number,
			title, subtitle, pattern_tag, read_time_minutes, asked_at_json, svg_keys_json, content_json
		FROM course_lessons WHERE id = ?
	`, id).Scan(
		&l.ID, &l.CourseSlug, &l.ChapterID, &l.ChapterNumber, &l.ChapterTitle, &l.LessonNumber,
		&l.Title, &l.Subtitle, &l.PatternTag, &l.ReadTimeMinutes, &askedJSON, &svgJSON, &contentRaw,
	)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(askedJSON), &l.AskedAt)
	_ = json.Unmarshal([]byte(svgJSON), &l.SVGKeys)
	l.Content = json.RawMessage(contentRaw)
	return &l, nil
}

// GetChapterQuiz returns a full chapter mastery quiz including questions.
func (p *PrepStore) GetChapterQuiz(id string) (*models.PrepChapterQuiz, error) {
	var qz models.PrepChapterQuiz
	var qsRaw string
	err := p.db.QueryRow(`
		SELECT id, course_slug, chapter_id, chapter_title, title, subtitle,
			duration_minutes, passing_score_pct, questions_json
		FROM course_quizzes WHERE id = ?
	`, id).Scan(
		&qz.ID, &qz.CourseSlug, &qz.ChapterID, &qz.ChapterTitle, &qz.Title, &qz.Subtitle,
		&qz.DurationMinutes, &qz.PassingScorePct, &qsRaw,
	)
	if err != nil {
		return nil, err
	}
	qz.Questions = json.RawMessage(qsRaw)
	var arr []any
	if json.Unmarshal([]byte(qsRaw), &arr) == nil {
		qz.QuestionCount = len(arr)
	}
	return &qz, nil
}

// ListProjects returns the 11 project descriptions from prep.db.
func (p *PrepStore) ListProjects() ([]models.PrepProject, error) {
	rows, err := p.db.Query(`SELECT id, title, short_desc_html, long_desc_html FROM projects ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []models.PrepProject
	for rows.Next() {
		var pr models.PrepProject
		if err := rows.Scan(&pr.ID, &pr.Title, &pr.ShortDescHTML, &pr.LongDescHTML); err != nil {
			return nil, err
		}
		out = append(out, pr)
	}
	return out, rows.Err()
}

// ListCompanies returns company prep profiles ordered by curated status and coding count.
func (p *PrepStore) ListCompanies(q string, curatedOnly bool) ([]models.PrepCompany, error) {
	var where []string
	var args []any
	if curatedOnly {
		where = append(where, "is_curated = 1")
	}
	if q != "" {
		like := "%" + strings.TrimSpace(q) + "%"
		where = append(where, "(name LIKE ? OR description LIKE ?)")
		args = append(args, like, like)
	}
	whereSQL := ""
	if len(where) > 0 {
		whereSQL = " WHERE " + strings.Join(where, " AND ")
	}

	rows, err := p.db.Query(`
		SELECT slug, name, norm_key, description, about, is_curated,
			coding_count, curated_coding_sets_count, curated_mcq_sets_count
		FROM companies`+whereSQL+` ORDER BY is_curated DESC, coding_count DESC, name ASC
	`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []models.PrepCompany
	for rows.Next() {
		var c models.PrepCompany
		var cur int
		if err := rows.Scan(
			&c.Slug, &c.Name, &c.NormKey, &c.Description, &c.About, &cur,
			&c.CodingCount, &c.CuratedCodingSetsCount, &c.CuratedMCQSetsCount,
		); err != nil {
			return nil, err
		}
		c.IsCurated = cur != 0
		out = append(out, c)
	}
	return out, rows.Err()
}

// MatchCompany finds the best matching company in prep.db for a placement drive's company name.
func (p *PrepStore) MatchCompany(name string) (*models.PrepCompany, error) {
	if p == nil {
		return nil, nil
	}
	nk := NormalizeCompanyKey(name)
	if nk == "" {
		return nil, nil
	}
	var c models.PrepCompany
	var cur int
	err := p.db.QueryRow(`
		SELECT slug, name, norm_key, description, about, is_curated,
			coding_count, curated_coding_sets_count, curated_mcq_sets_count
		FROM companies WHERE norm_key = ? LIMIT 1
	`, nk).Scan(
		&c.Slug, &c.Name, &c.NormKey, &c.Description, &c.About, &cur,
		&c.CodingCount, &c.CuratedCodingSetsCount, &c.CuratedMCQSetsCount,
	)
	if errors.Is(err, sql.ErrNoRows) {
		// Substring fallback on norm_key
		err = p.db.QueryRow(`
			SELECT slug, name, norm_key, description, about, is_curated,
				coding_count, curated_coding_sets_count, curated_mcq_sets_count
			FROM companies
			WHERE norm_key != '' AND (? LIKE '%' || norm_key || '%' OR norm_key LIKE '%' || ? || '%')
			ORDER BY is_curated DESC, coding_count DESC LIMIT 1
		`, nk, nk).Scan(
			&c.Slug, &c.Name, &c.NormKey, &c.Description, &c.About, &cur,
			&c.CodingCount, &c.CuratedCodingSetsCount, &c.CuratedMCQSetsCount,
		)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	c.IsCurated = cur != 0
	return &c, nil
}

// GetCompanyPack loads full company prep pack details including curated sets, coding problems, and MCQ sets.
func (p *PrepStore) GetCompanyPack(slug string, progMap map[int]models.CodingProgress, stats map[int]AssessmentAttemptStat) (*models.CompanyPrepPack, error) {
	var c models.PrepCompany
	var cur int
	err := p.db.QueryRow(`
		SELECT slug, name, norm_key, description, about, is_curated,
			coding_count, curated_coding_sets_count, curated_mcq_sets_count
		FROM companies WHERE slug = ?
	`, slug).Scan(
		&c.Slug, &c.Name, &c.NormKey, &c.Description, &c.About, &cur,
		&c.CodingCount, &c.CuratedCodingSetsCount, &c.CuratedMCQSetsCount,
	)
	if err != nil {
		return nil, err
	}
	c.IsCurated = cur != 0

	pack := &models.CompanyPrepPack{Company: c}

	sRows, err := p.db.Query(`
		SELECT id, company_slug, kind, external_id, title, item_ids_json, item_count
		FROM company_prep_sets WHERE company_slug = ? ORDER BY kind ASC, external_id ASC
	`, slug)
	if err == nil {
		for sRows.Next() {
			var s models.CompanyPrepSet
			var idsRaw string
			if err := sRows.Scan(&s.ID, &s.CompanySlug, &s.Kind, &s.ExternalID, &s.Title, &idsRaw, &s.ItemCount); err == nil {
				_ = json.Unmarshal([]byte(idsRaw), &s.ItemIDs)
				if s.Kind == "coding" {
					pack.CodingSets = append(pack.CodingSets, s)
				} else {
					pack.MCQSets = append(pack.MCQSets, s)
				}
			}
		}
		_ = sRows.Close()
	}

	coding, _, err := p.ListCodingProblems("", "", "", slug, "", 100, 0, progMap)
	if err == nil {
		pack.CodingProblems = coding
	}

	mcqs, _, err := p.ListMCQAssessments("", "", slug, false, 50, 0, stats)
	if err == nil {
		pack.MCQAssessments = mcqs
	}

	return pack, nil
}

func buildFTSQuery(raw string) string {
	cleaned := nonAlnumRe.ReplaceAllString(strings.ToLower(raw), " ")
	fields := strings.Fields(cleaned)
	if len(fields) == 0 {
		return ""
	}
	parts := make([]string, 0, len(fields))
	for _, f := range fields {
		if len(f) >= 2 {
			parts = append(parts, f+"*")
		} else {
			parts = append(parts, f)
		}
	}
	return strings.Join(parts, " AND ")
}
