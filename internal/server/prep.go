package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"placement-tracker/internal/db"
	"placement-tracker/internal/models"
	"placement-tracker/internal/prep"
)

// SetPrepStore attaches an optional read-only prep.db store to the server.
func (s *Server) SetPrepStore(store *db.PrepStore) {
	s.mu.Lock()
	s.prepStore = store
	s.mu.Unlock()
}

// getPrepStore returns the active PrepStore, lazily opening prep.db if it was
// placed in the data directory after server startup.
func (s *Server) getPrepStore() (*db.PrepStore, error) {
	s.mu.Lock()
	if s.prepStore != nil {
		st := s.prepStore
		s.mu.Unlock()
		return st, nil
	}
	s.mu.Unlock()

	prepPath := filepath.Join(filepath.Dir(s.profilePath), "prep.db")
	opened, err := db.OpenPrepStore(prepPath)
	if err != nil || opened == nil {
		return nil, err
	}

	s.mu.Lock()
	if s.prepStore == nil {
		s.prepStore = opened
	} else {
		_ = opened.Close()
	}
	st := s.prepStore
	s.mu.Unlock()
	return st, nil
}

func (s *Server) requirePrepStore(w http.ResponseWriter) (*db.PrepStore, bool) {
	st, err := s.getPrepStore()
	if err != nil {
		http.Error(w, "failed to open prep.db: "+err.Error(), http.StatusInternalServerError)
		return nil, false
	}
	if st == nil {
		http.Error(w, "prep.db is not installed in data directory", http.StatusNotFound)
		return nil, false
	}
	return st, true
}

func (s *Server) handlePrepStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, err := s.getPrepStore()
	if err != nil {
		writeJSON(w, http.StatusOK, models.PrepStatus{
			Available: false,
			Error:     err.Error(),
		})
		return
	}
	if st == nil {
		writeJSON(w, http.StatusOK, models.PrepStatus{Available: false})
		return
	}
	status, err := st.Status(s.repo)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handlePrepRuntimes(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"runtimes": prep.DetectRuntimes(r.Context()),
	})
}

func (s *Server) handlePrepRuntimeInstall(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Language string `json:"language"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16*1024)).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	res, err := prep.InstallRuntime(r.Context(), strings.TrimSpace(strings.ToLower(req.Language)))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handlePrepAssets(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	key := strings.TrimPrefix(r.URL.Path, "/api/prep/assets/")
	if key == "" || strings.Contains(key, "..") {
		http.NotFound(w, r)
		return
	}
	data, mime, err := st.GetAsset(key)
	if errors.Is(err, sql.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if mime == "" {
		mime = "image/svg+xml"
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	_, _ = w.Write(data)
}

func (s *Server) handlePrepMCQTags(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	tags, err := st.ListMCQTags()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tags": tags})
}

func (s *Server) handlePrepMCQAssessments(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	q := r.URL.Query()
	limit, offset := parseLimitOffset(q.Get("limit"), q.Get("offset"), 40)
	featuredOnly := q.Get("featured") == "1" || q.Get("featured") == "true"

	stats, _ := s.repo.GetMCQAttemptStatsByAssessment()
	items, total, err := st.ListMCQAssessments(q.Get("tag"), q.Get("q"), q.Get("company"), featuredOnly, limit, offset, stats)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items":  items,
		"total":  total,
		"limit":  limit,
		"offset": offset,
	})
}

func (s *Server) handlePrepMCQAssessmentByID(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	rawID := strings.TrimPrefix(r.URL.Path, "/api/prep/mcq/assessments/")
	id, err := strconv.Atoi(strings.TrimSuffix(rawID, "/"))
	if err != nil || id <= 0 {
		http.Error(w, "invalid assessment id", http.StatusBadRequest)
		return
	}
	assess, questions, err := st.GetMCQAssessment(id)
	if errors.Is(err, sql.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"assessment": assess,
		"questions":  questions,
	})
}

func (s *Server) handlePrepMCQPractice(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	q := r.URL.Query()
	limit, offset := parseLimitOffset(q.Get("limit"), q.Get("offset"), 20)
	shuffle := q.Get("shuffle") != "0" && q.Get("shuffle") != "false"
	items, total, err := st.ListMCQQuestionsByTag(q.Get("tag"), q.Get("q"), limit, offset, shuffle)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"questions": items,
		"total":     total,
	})
}

func (s *Server) handlePrepMCQAttempts(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		q := r.URL.Query()
		assessID, _ := strconv.Atoi(q.Get("assessment_id"))
		limit, _ := strconv.Atoi(q.Get("limit"))
		items, err := s.repo.ListMCQAttempts(assessID, limit)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"attempts": items})
	case http.MethodPost:
		var req models.MCQAttempt
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid attempt payload: "+err.Error(), http.StatusBadRequest)
			return
		}
		if err := s.repo.SaveMCQAttempt(&req); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusCreated, req)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handlePrepCoding(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	q := r.URL.Query()
	limit, offset := parseLimitOffset(q.Get("limit"), q.Get("offset"), 40)
	progMap, _ := s.repo.ListCodingProgressMap()
	items, total, err := st.ListCodingProblems(
		q.Get("q"), q.Get("difficulty"), q.Get("tag"), q.Get("company"), q.Get("status"),
		limit, offset, progMap,
	)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	resp := map[string]any{
		"items":  items,
		"total":  total,
		"limit":  limit,
		"offset": offset,
	}
	if q.Get("meta") == "1" {
		tags, companies, mErr := st.ListCodingFilterMeta()
		if mErr == nil {
			resp["tags"] = tags
			resp["companies"] = companies
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handlePrepCodingRoutes(w http.ResponseWriter, r *http.Request) {
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/prep/coding/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		http.NotFound(w, r)
		return
	}
	id, err := strconv.Atoi(parts[0])
	if err != nil || id <= 0 {
		http.Error(w, "invalid coding problem id", http.StatusBadRequest)
		return
	}

	if len(parts) == 1 && r.Method == http.MethodGet {
		prob, err := st.GetCodingProblem(id)
		if errors.Is(err, sql.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if pr, err := s.repo.GetCodingProgress(id); err == nil && pr != nil {
			prob.Progress = pr
			prob.UserStatus = pr.Status
			prob.Bookmarked = pr.Bookmarked
		}
		writeJSON(w, http.StatusOK, prob)
		return
	}

	if len(parts) == 2 && parts[1] == "run" && r.Method == http.MethodPost {
		var req struct {
			Language     string `json:"language"`
			Code         string `json:"code"`
			SaveProgress bool   `json:"save_progress"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid request body", http.StatusBadRequest)
			return
		}
		prob, err := st.GetCodingProblem(id)
		if errors.Is(err, sql.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		runRes, err := prep.RunTestCases(r.Context(), req.Language, req.Code, prob.TestCases)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if req.SaveProgress {
			existing, _ := s.repo.GetCodingProgress(id)
			status := "attempted"
			if runRes.AllPassed {
				status = "solved"
			} else if existing != nil && existing.Status == "solved" {
				status = "solved"
			}
			bm := false
			notes := ""
			if existing != nil {
				bm = existing.Bookmarked
				notes = existing.Notes
			}
			_ = s.repo.UpsertCodingProgress(&models.CodingProgress{
				QuestionID:  id,
				Status:      status,
				Language:    req.Language,
				Code:        req.Code,
				PassedCases: runRes.PassedCount,
				TotalCases:  runRes.TotalCount,
				Bookmarked:  bm,
				Notes:       notes,
			})
		}
		writeJSON(w, http.StatusOK, runRes)
		return
	}

	if len(parts) == 2 && parts[1] == "progress" && r.Method == http.MethodPut {
		var req models.CodingProgress
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid progress body", http.StatusBadRequest)
			return
		}
		req.QuestionID = id
		if err := s.repo.UpsertCodingProgress(&req); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		saved, _ := s.repo.GetCodingProgress(id)
		writeJSON(w, http.StatusOK, saved)
		return
	}

	http.Error(w, "method or route not allowed", http.StatusMethodNotAllowed)
}

func (s *Server) handlePrepSQL(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	q := r.URL.Query()
	limit, offset := parseLimitOffset(q.Get("limit"), q.Get("offset"), 40)
	progMap, _ := s.repo.ListSQLProgressMap()
	items, total, tags, err := st.ListSQLProblems(q.Get("q"), q.Get("difficulty"), q.Get("tag"), limit, offset, progMap)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items":  items,
		"total":  total,
		"tags":   tags,
		"limit":  limit,
		"offset": offset,
	})
}

func (s *Server) handlePrepSQLRoutes(w http.ResponseWriter, r *http.Request) {
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/prep/sql/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		http.NotFound(w, r)
		return
	}
	id, err := strconv.Atoi(parts[0])
	if err != nil || id <= 0 {
		http.Error(w, "invalid sql id", http.StatusBadRequest)
		return
	}

	if len(parts) == 1 && r.Method == http.MethodGet {
		prob, err := st.GetSQLProblem(id)
		if errors.Is(err, sql.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if pr, err := s.repo.GetSQLProgress(id); err == nil && pr != nil {
			prob.Progress = pr
			prob.UserStatus = pr.Status
			prob.Bookmarked = pr.Bookmarked
		}
		writeJSON(w, http.StatusOK, prob)
		return
	}

	if len(parts) == 2 && parts[1] == "progress" && r.Method == http.MethodPut {
		var req models.SQLProgress
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid progress payload", http.StatusBadRequest)
			return
		}
		req.SQLQuestionID = id
		if err := s.repo.UpsertSQLProgress(&req); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		saved, _ := s.repo.GetSQLProgress(id)
		writeJSON(w, http.StatusOK, saved)
		return
	}

	http.Error(w, "method or route not allowed", http.StatusMethodNotAllowed)
}

func (s *Server) handlePrepCourses(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	q := r.URL.Query()
	completedCounts, _ := s.repo.ListCourseCompletedCounts()
	courses, categories, err := st.ListCourses(q.Get("category"), q.Get("q"), completedCounts)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	projects, _ := st.ListProjects()
	writeJSON(w, http.StatusOK, map[string]any{
		"courses":    courses,
		"categories": categories,
		"projects":   projects,
	})
}

func (s *Server) handlePrepCourseBySlug(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	slug := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/prep/courses/"), "/")
	if slug == "" {
		http.NotFound(w, r)
		return
	}
	prog, _ := s.repo.ListLessonProgressByCourse(slug)
	course, chapters, err := st.GetCourse(slug, prog)
	if errors.Is(err, sql.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"course":   course,
		"chapters": chapters,
	})
}

func (s *Server) handlePrepLessonRoutes(w http.ResponseWriter, r *http.Request) {
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/prep/lessons/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		http.NotFound(w, r)
		return
	}
	lessonID := parts[0]

	if len(parts) == 1 && r.Method == http.MethodGet {
		lesson, err := st.GetLesson(lessonID)
		if errors.Is(err, sql.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if prog, err := s.repo.ListLessonProgressByCourse(lesson.CourseSlug); err == nil {
			if lp, ok := prog[lessonID]; ok {
				lesson.Completed = lp.Completed
				lesson.Bookmarked = lp.Bookmarked
			}
		}
		writeJSON(w, http.StatusOK, lesson)
		return
	}

	if len(parts) == 2 && parts[1] == "progress" && r.Method == http.MethodPut {
		var req models.PrepLessonProgress
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&req); err != nil {
			http.Error(w, "invalid progress body", http.StatusBadRequest)
			return
		}
		req.LessonID = lessonID
		if err := s.repo.UpsertLessonProgress(&req); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, req)
		return
	}

	http.Error(w, "method or route not allowed", http.StatusMethodNotAllowed)
}

func (s *Server) handlePrepQuizByID(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	quizID := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/prep/quizzes/"), "/")
	if quizID == "" {
		http.NotFound(w, r)
		return
	}
	quiz, err := st.GetChapterQuiz(quizID)
	if errors.Is(err, sql.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, quiz)
}

func (s *Server) handlePrepCompanies(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	q := r.URL.Query()
	curatedOnly := q.Get("curated") == "1" || q.Get("curated") == "true"
	companies, err := st.ListCompanies(q.Get("q"), curatedOnly)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"companies": companies})
}

func (s *Server) handlePrepCompanyRoutes(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	st, ok := s.requirePrepStore(w)
	if !ok {
		return
	}
	slug := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/prep/companies/"), "/")
	if slug == "" {
		http.NotFound(w, r)
		return
	}
	if slug == "match" {
		name := r.URL.Query().Get("name")
		matched, err := st.MatchCompany(name)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"company": matched})
		return
	}

	progMap, _ := s.repo.ListCodingProgressMap()
	stats, _ := s.repo.GetMCQAttemptStatsByAssessment()
	pack, err := st.GetCompanyPack(slug, progMap, stats)
	if errors.Is(err, sql.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, pack)
}

func parseLimitOffset(rawLimit, rawOffset string, defaultLimit int) (int, int) {
	limit := defaultLimit
	if rawLimit != "" {
		if n, err := strconv.Atoi(rawLimit); err == nil && n > 0 && n <= 100 {
			limit = n
		}
	}
	offset := 0
	if rawOffset != "" {
		if n, err := strconv.Atoi(rawOffset); err == nil && n >= 0 {
			offset = n
		}
	}
	return limit, offset
}
