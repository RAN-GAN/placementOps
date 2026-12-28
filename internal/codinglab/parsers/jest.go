package parsers

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
)

// TestCase represents one normalized test assertion result.
type TestCase struct {
	FullName        string   `json:"full_name"`
	Status          string   `json:"status"` // passed | failed | skipped
	DurationMS      int64    `json:"duration_ms"`
	FailureMessages []string `json:"failure_messages,omitempty"`
}

// TestSuite groups assertions from a single test file/suite.
type TestSuite struct {
	Name       string     `json:"name"`
	Status     string     `json:"status"`
	DurationMS int64      `json:"duration_ms"`
	Tests      []TestCase `json:"tests"`
}

// TestResult is the normalized output returned by any Coding Lab test parser.
type TestResult struct {
	Passed       int         `json:"passed"`
	Failed       int         `json:"failed"`
	Skipped      int         `json:"skipped"`
	Total        int         `json:"total"`
	FailedSuites int         `json:"failed_suites"`
	DurationMS   int64       `json:"duration_ms"`
	Success      bool        `json:"success"`
	Suites       []TestSuite `json:"suites"`
}

type jestReport struct {
	Success             bool  `json:"success"`
	NumTotalTests       int   `json:"numTotalTests"`
	NumPassedTests      int   `json:"numPassedTests"`
	NumFailedTests      int   `json:"numFailedTests"`
	NumFailedTestSuites int   `json:"numFailedTestSuites"`
	NumPending          int   `json:"numPendingTests"`
	NumTodo             int   `json:"numTodoTests"`
	StartTime           int64 `json:"startTime"`
	TestResults    []struct {
		Name             string `json:"name"`
		Status           string `json:"status"`
		Message          string `json:"message"`
		StartTime        int64  `json:"startTime"`
		EndTime          int64  `json:"endTime"`
		AssertionResults []struct {
			FullName        string   `json:"fullName"`
			Title           string   `json:"title"`
			Status          string   `json:"status"`
			Duration        *float64 `json:"duration"`
			FailureMessages []string `json:"failureMessages"`
		} `json:"assertionResults"`
	} `json:"testResults"`
}

// ParseJestJSON parses Jest `--json` output (tolerating trailing/leading log noise around the JSON object).
func ParseJestJSON(raw []byte) (*TestResult, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return nil, fmt.Errorf("empty jest json output")
	}
	payload := extractJSONObject(trimmed)
	var rep jestReport
	if err := json.Unmarshal([]byte(payload), &rep); err != nil {
		return nil, fmt.Errorf("parse jest json: %w", err)
	}

	failedSuites := rep.NumFailedTestSuites
	countedFailedSuites := 0
	for _, tr := range rep.TestResults {
		if normalizeStatus(tr.Status) == "failed" {
			countedFailedSuites++
		}
	}
	if countedFailedSuites > failedSuites {
		failedSuites = countedFailedSuites
	}

	res := &TestResult{
		Passed:       rep.NumPassedTests,
		Failed:       rep.NumFailedTests,
		Skipped:      rep.NumPending + rep.NumTodo,
		Total:        rep.NumTotalTests,
		FailedSuites: failedSuites,
		Success:      rep.Success && rep.NumFailedTests == 0 && failedSuites == 0,
		Suites:       make([]TestSuite, 0, len(rep.TestResults)),
	}

	var sumDur int64
	for _, tr := range rep.TestResults {
		dur := tr.EndTime - tr.StartTime
		if dur < 0 {
			dur = 0
		}
		sumDur += dur
		suite := TestSuite{
			Name:       filepath.Base(tr.Name),
			Status:     normalizeStatus(tr.Status),
			DurationMS: dur,
			Tests:      make([]TestCase, 0, len(tr.AssertionResults)),
		}
		for _, ar := range tr.AssertionResults {
			name := strings.TrimSpace(ar.FullName)
			if name == "" {
				name = strings.TrimSpace(ar.Title)
			}
			var tDur int64
			if ar.Duration != nil && *ar.Duration > 0 {
				tDur = int64(*ar.Duration)
			}
			suite.Tests = append(suite.Tests, TestCase{
				FullName:        name,
				Status:          normalizeStatus(ar.Status),
				DurationMS:      tDur,
				FailureMessages: ar.FailureMessages,
			})
		}
		if len(suite.Tests) == 0 && strings.TrimSpace(tr.Message) != "" && suite.Status == "failed" {
			suite.Tests = append(suite.Tests, TestCase{
				FullName:        suite.Name + " (suite error)",
				Status:          "failed",
				FailureMessages: []string{strings.TrimSpace(tr.Message)},
			})
		}
		res.Suites = append(res.Suites, suite)
	}
	res.DurationMS = sumDur
	if res.Total == 0 {
		for _, s := range res.Suites {
			for _, tc := range s.Tests {
				res.Total++
				switch tc.Status {
				case "passed":
					res.Passed++
				case "failed":
					res.Failed++
				default:
					res.Skipped++
				}
			}
		}
	}
	return res, nil
}

func normalizeStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "passed":
		return "passed"
	case "failed":
		return "failed"
	default:
		return "skipped"
	}
}

func extractJSONObject(s string) string {
	if strings.HasPrefix(s, "{") && strings.HasSuffix(s, "}") {
		return s
	}
	start := strings.IndexByte(s, '{')
	end := strings.LastIndexByte(s, '}')
	if start >= 0 && end > start {
		return s[start : end+1]
	}
	return s
}
