package models

import "encoding/json"

// PrepStatus describes whether prep.db is loaded and what content counts it provides.
type PrepStatus struct {
	Available           bool              `json:"available"`
	DBPath              string            `json:"db_path,omitempty"`
	SchemaVersion       string            `json:"schema_version,omitempty"`
	BuiltAt             string            `json:"built_at,omitempty"`
	Counts              map[string]int    `json:"counts,omitempty"`
	UserProgressSummary *PrepUserProgress `json:"user_progress,omitempty"`
	Error               string            `json:"error,omitempty"`
}

// PrepUserProgress summarizes the user's personal progress stored in placements.db.
type PrepUserProgress struct {
	MCQAttempts      int `json:"mcq_attempts"`
	CodingSolved     int `json:"coding_solved"`
	CodingAttempted  int `json:"coding_attempted"`
	SQLSolved        int `json:"sql_solved"`
	LessonsCompleted int `json:"lessons_completed"`
}

// PrepRuntime describes a local compiler/interpreter availability and OS install hint.
type PrepRuntime struct {
	Language       string `json:"language"`
	Label          string `json:"label"`
	Available      bool   `json:"available"`
	Command        string `json:"command,omitempty"`
	Version        string `json:"version,omitempty"`
	InstallCommand string `json:"install_command"`
	InstallNote    string `json:"install_note"`
}

// MCQTag summarizes an MCQ topic tag.
type MCQTag struct {
	ID              int    `json:"id"`
	Slug            string `json:"slug"`
	Name            string `json:"name"`
	Description     string `json:"description"`
	AssessmentCount int    `json:"assessment_count"`
	QuestionCount   int    `json:"question_count"`
}

// MCQAssessment describes a timed or untimed MCQ assessment set.
type MCQAssessment struct {
	ID                int     `json:"id"`
	Name              string  `json:"name"`
	TagName           string  `json:"tag_name"`
	CategoryName      string  `json:"category_name"`
	Complexity        string  `json:"complexity"`
	DurationMinutes   int     `json:"duration_minutes"`
	IsNegativeMarking bool    `json:"is_negative_marking"`
	NegativeWeightage float64 `json:"negative_weightage"`
	Weightage         int     `json:"weightage"`
	IsFeatured        bool    `json:"is_featured"`
	CompanySlug       string  `json:"company_slug,omitempty"`
	QuestionCount     int     `json:"question_count"`
	BestScore         *float64 `json:"best_score,omitempty"`
	MaxScore          *float64 `json:"max_score,omitempty"`
	AttemptsCount     int      `json:"attempts_count,omitempty"`
}

// MCQOption is one selectable option inside an MCQ question.
type MCQOption struct {
	Seq       int    `json:"seq"`
	Text      string `json:"text"`
	IsCorrect int    `json:"isCorrect,omitempty"`
}

// MCQQuestion represents a single or multi-select MCQ.
type MCQQuestion struct {
	ID            int         `json:"id"`
	QuestionHTML  string      `json:"question_html"`
	QuestionText  string      `json:"question_text"`
	Type          string      `json:"type"` // single | multi
	Weightage     int         `json:"weightage"`
	Options       []MCQOption `json:"options"`
	CorrectSeqs   []int       `json:"correct_seqs"`
	CorrectOption string      `json:"correct_option"`
	AnswerMissing bool        `json:"answer_missing"`
	Tags          []string    `json:"tags"`
}

// MCQAttempt records one completed MCQ assessment or topic drill in placements.db.
type MCQAttempt struct {
	ID              int64           `json:"id"`
	AssessmentID    int             `json:"assessment_id"`
	Mode            string          `json:"mode"` // exam | practice | drill
	Title           string          `json:"title"`
	Tag             string          `json:"tag"`
	TotalQuestions  int             `json:"total_questions"`
	CorrectCount    int             `json:"correct_count"`
	WrongCount      int             `json:"wrong_count"`
	SkippedCount    int             `json:"skipped_count"`
	Score           float64         `json:"score"`
	MaxScore        float64         `json:"max_score"`
	DurationSeconds int             `json:"duration_seconds"`
	Answers         json.RawMessage `json:"answers"`
	CreatedAt       string          `json:"created_at"`
}

// CodingTestCase is one stdin/stdout test case for a coding problem.
type CodingTestCase struct {
	ID     int    `json:"id"`
	Name   string `json:"name"`
	Input  string `json:"input"`
	Output string `json:"output"`
	Hidden bool   `json:"hidden"`
}

// CodingProblemSummary is the list-view payload for a coding problem.
type CodingProblemSummary struct {
	ID            int      `json:"id"`
	Title         string   `json:"title"`
	Difficulty    string   `json:"difficulty"`
	Tags          []string `json:"tags"`
	Companies     []string `json:"companies"`
	TestCaseCount int      `json:"test_case_count"`
	UserStatus    string   `json:"user_status,omitempty"` // unsolved | attempted | solved
	Bookmarked    bool     `json:"bookmarked,omitempty"`
}

// CodingProblem is the full problem detail including driver code and test cases.
type CodingProblem struct {
	CodingProblemSummary
	DescriptionHTML string            `json:"description_html"`
	DescriptionText string            `json:"description_text"`
	ConstraintsHTML string            `json:"constraints_html"`
	ExamplesHTML    string            `json:"examples_html"`
	DriverCode      map[string]string `json:"driver_code"`
	TestCases       []CodingTestCase  `json:"test_cases"`
	Progress        *CodingProgress   `json:"progress,omitempty"`
}

// CodingProgress stores the user's code and status for a coding problem in placements.db.
type CodingProgress struct {
	QuestionID  int    `json:"question_id"`
	Status      string `json:"status"` // unsolved | attempted | solved
	Language    string `json:"language"`
	Code        string `json:"code"`
	PassedCases int    `json:"passed_cases"`
	TotalCases  int    `json:"total_cases"`
	Bookmarked  bool   `json:"bookmarked"`
	Notes       string `json:"notes"`
	UpdatedAt   string `json:"updated_at,omitempty"`
}

// CodingTestCaseResult is the output of running one test case locally.
type CodingTestCaseResult struct {
	Index     int    `json:"index"`
	Name      string `json:"name"`
	Hidden    bool   `json:"hidden"`
	Input     string `json:"input"`
	Expected  string `json:"expected"`
	Actual    string `json:"actual"`
	Stderr    string `json:"stderr,omitempty"`
	Passed    bool   `json:"passed"`
	TimedOut  bool   `json:"timed_out,omitempty"`
	RuntimeMS int64  `json:"runtime_ms"`
}

// CodingRunResponse summarizes a local test execution run.
type CodingRunResponse struct {
	Language     string                 `json:"language"`
	Compiled     bool                   `json:"compiled"`
	CompileError string                 `json:"compile_error,omitempty"`
	PassedCount  int                    `json:"passed_count"`
	TotalCount   int                    `json:"total_count"`
	AllPassed    bool                   `json:"all_passed"`
	Results      []CodingTestCaseResult `json:"results"`
}

// SQLProblem represents one SQL challenge from prep.db.
type SQLProblem struct {
	ID               int          `json:"id"`
	Title            string       `json:"title"`
	DetailsText      string       `json:"details_text"`
	DatabaseName     string       `json:"database_name"`
	Difficulty       string       `json:"difficulty"`
	Tags             []string     `json:"tags"`
	AssignmentTitles []string     `json:"assignment_titles"`
	UserStatus       string       `json:"user_status,omitempty"`
	Bookmarked       bool         `json:"bookmarked,omitempty"`
	Progress         *SQLProgress `json:"progress,omitempty"`
}

// SQLProgress stores the user's SQL query and status in placements.db.
type SQLProgress struct {
	SQLQuestionID int    `json:"sql_question_id"`
	Status        string `json:"status"`
	QueryText     string `json:"query_text"`
	Bookmarked    bool   `json:"bookmarked"`
	Notes         string `json:"notes"`
	UpdatedAt     string `json:"updated_at,omitempty"`
}

// PrepCourse summarizes one of the 32 text courses.
type PrepCourse struct {
	Slug            string   `json:"slug"`
	CourseID        int      `json:"course_id"`
	Title           string   `json:"title"`
	Subtitle        string   `json:"subtitle"`
	Description     string   `json:"description"`
	Category        string   `json:"category"`
	Difficulty      string   `json:"difficulty"`
	EstimatedHours  float64  `json:"estimated_hours"`
	TotalChapters   int      `json:"total_chapters"`
	TotalLessons    int      `json:"total_lessons"`
	TotalQuizzes    int      `json:"total_quizzes"`
	TotalChallenges int      `json:"total_challenges"`
	Tags            []string `json:"tags"`
	CompletedCount  int      `json:"completed_count,omitempty"`
}

// PrepChapter summarizes a chapter and its lesson stubs inside a course.
type PrepChapter struct {
	ID            string            `json:"id"`
	CourseSlug    string            `json:"course_slug"`
	ChapterNumber int               `json:"chapter_number"`
	Title         string            `json:"title"`
	Description   string            `json:"description"`
	LessonCount   int               `json:"lesson_count"`
	Lessons       []PrepLessonStub  `json:"lessons,omitempty"`
	Quiz          *PrepChapterQuiz  `json:"quiz,omitempty"`
}

// PrepLessonStub is a lightweight lesson entry for course TOCs.
type PrepLessonStub struct {
	ID              string   `json:"id"`
	ChapterID       string   `json:"chapter_id"`
	ChapterNumber   int      `json:"chapter_number"`
	LessonNumber    int      `json:"lesson_number"`
	Title           string   `json:"title"`
	Subtitle        string   `json:"subtitle"`
	PatternTag      string   `json:"pattern_tag"`
	ReadTimeMinutes int      `json:"read_time_minutes"`
	AskedAt         []string `json:"asked_at"`
	Completed       bool     `json:"completed,omitempty"`
	Bookmarked      bool     `json:"bookmarked,omitempty"`
}

// PrepLesson holds the full structured JSON payload of a lesson.
type PrepLesson struct {
	PrepLessonStub
	CourseSlug   string          `json:"course_slug"`
	ChapterTitle string          `json:"chapter_title"`
	SVGKeys      []string        `json:"svg_keys"`
	Content      json.RawMessage `json:"content"`
}

// PrepChapterQuiz is a chapter mastery quiz embedded in a course.
type PrepChapterQuiz struct {
	ID              string          `json:"id"`
	CourseSlug      string          `json:"course_slug"`
	ChapterID       string          `json:"chapter_id"`
	ChapterTitle    string          `json:"chapter_title"`
	Title           string          `json:"title"`
	Subtitle        string          `json:"subtitle"`
	DurationMinutes int             `json:"duration_minutes"`
	PassingScorePct int             `json:"passing_score_pct"`
	Questions       json.RawMessage `json:"questions,omitempty"`
	QuestionCount   int             `json:"question_count"`
}

// PrepLessonProgress stores completion/bookmark state in placements.db.
type PrepLessonProgress struct {
	LessonID      string `json:"lesson_id"`
	CourseSlug    string `json:"course_slug"`
	Completed     bool   `json:"completed"`
	Bookmarked    bool   `json:"bookmarked"`
	QuizBestScore int    `json:"quiz_best_score"`
	UpdatedAt     string `json:"updated_at,omitempty"`
}

// PrepProject holds one project description from prep.db.
type PrepProject struct {
	ID            int    `json:"id"`
	Title         string `json:"title"`
	ShortDescHTML string `json:"short_desc_html"`
	LongDescHTML  string `json:"long_desc_html"`
}

// PrepCompany summarizes a company prep profile.
type PrepCompany struct {
	Slug                   string `json:"slug"`
	Name                   string `json:"name"`
	NormKey                string `json:"norm_key"`
	Description            string `json:"description"`
	About                  string `json:"about,omitempty"`
	IsCurated              bool   `json:"is_curated"`
	CodingCount            int    `json:"coding_count"`
	CuratedCodingSetsCount int    `json:"curated_coding_sets_count"`
	CuratedMCQSetsCount    int    `json:"curated_mcq_sets_count"`
}

// CompanyPrepSet is a curated coding or MCQ set for a company.
type CompanyPrepSet struct {
	ID          string `json:"id"`
	CompanySlug string `json:"company_slug"`
	Kind        string `json:"kind"` // coding | mcq
	ExternalID  int    `json:"external_id"`
	Title       string `json:"title"`
	ItemIDs     []int  `json:"item_ids"`
	ItemCount   int    `json:"item_count"`
}

// CompanyPrepPack combines company profile, curated sets, and tagged coding/MCQ items.
type CompanyPrepPack struct {
	Company         PrepCompany            `json:"company"`
	CodingSets      []CompanyPrepSet       `json:"coding_sets"`
	MCQSets         []CompanyPrepSet       `json:"mcq_sets"`
	CodingProblems  []CodingProblemSummary `json:"coding_problems"`
	MCQAssessments  []MCQAssessment        `json:"mcq_assessments"`
}
