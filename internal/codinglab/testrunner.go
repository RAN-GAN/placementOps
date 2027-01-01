package codinglab

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"placement-tracker/internal/codinglab/parsers"
)

// TestAttempt captures a single executed test run along with detected regressions.
type TestAttempt struct {
	Attempt     int                 `json:"attempt"`
	Passed      int                 `json:"passed"`
	Failed      int                 `json:"failed"`
	Skipped     int                 `json:"skipped"`
	Total       int                 `json:"total"`
	DurationMS  int64               `json:"duration_ms"`
	Success     bool                `json:"success"`
	Regressions []string            `json:"regressions"`
	Result      *parsers.TestResult `json:"result,omitempty"`
	RawPath     string              `json:"raw_path,omitempty"`
	RawOutput   string              `json:"raw_output,omitempty"`
	Error       string              `json:"error,omitempty"`
	CreatedAt   time.Time           `json:"created_at"`
}

// RunTests executes the challenge's locked test command inside the container as test_runner.user,
// parses the JSON report, saves raw output under test-results/attempt-NNN.json, and computes regressions.
func RunTests(
	ctx context.Context,
	docker *DockerClient,
	sessionDir string,
	env *RunningEnv,
	manifest *Manifest,
	attempt int,
	prev *parsers.TestResult,
) (*TestAttempt, error) {
	timeout := time.Duration(manifest.TestRunner.TimeoutSeconds) * time.Second
	if timeout <= 0 {
		timeout = 120 * time.Second
	}
	user := manifest.TestRunner.User
	if strings.TrimSpace(user) == "" {
		user = "tester"
	}

	execRes, execErr := docker.Exec(ctx, env.Project, env.ComposeFiles, manifest.WorkspaceService, user, manifest.TestRunner.Command, timeout)

	// Read JSON report from report_path inside container if configured, otherwise fall back to stdout.
	rawReport := execRes.Stdout
	if rp := strings.TrimSpace(manifest.TestRunner.ReportPath); rp != "" {
		readRes, readErr := docker.Exec(ctx, env.Project, env.ComposeFiles, manifest.WorkspaceService, user, []string{"cat", rp}, 15*time.Second)
		if readErr == nil && strings.TrimSpace(readRes.Stdout) != "" {
			rawReport = readRes.Stdout
		}
	}

	resultsDir := filepath.Join(sessionDir, "test-results")
	if err := os.MkdirAll(resultsDir, 0o755); err != nil {
		return nil, err
	}
	rawExt := ".json"
	if strings.EqualFold(manifest.TestRunner.Format, "junit-xml") || strings.EqualFold(manifest.TestRunner.Format, "junit") {
		rawExt = ".xml"
	}
	rawPath := filepath.Join(resultsDir, fmt.Sprintf("attempt-%03d%s", attempt, rawExt))
	if err := os.WriteFile(rawPath, []byte(rawReport), 0o644); err != nil {
		return nil, err
	}

	ta := &TestAttempt{
		Attempt:     attempt,
		DurationMS:  execRes.Duration.Milliseconds(),
		Regressions: []string{},
		RawPath:     rawPath,
		CreatedAt:   time.Now().UTC(),
	}

	// Capture combined stdout/stderr (including console.log from tests) for every run.
	combined := strings.TrimSpace(stripANSI(execRes.Stdout + "\n" + execRes.Stderr))
	if combined != "" {
		ta.RawOutput = truncateText(combined, 16000)
	}

	if execRes.TimedOut {
		ta.Error = fmt.Sprintf("test execution timed out after %s", timeout)
		return ta, nil
	}

	switch strings.ToLower(manifest.TestRunner.Format) {
	case "jest-json", "":
		parsed, err := parsers.ParseJestJSON([]byte(rawReport))
		if err != nil {
			ta.Error = summarizeTestRunError("Jest JSON", err, combined, execRes, execErr)
			return ta, nil
		}
		applyParsedTestResult(ta, parsed, prev)
		if ta.Total == 0 && (execErr != nil || execRes.ExitCode != 0) {
			ta.Success = false
			ta.Error = summarizeTestRunError("Jest JSON", fmt.Errorf("no test cases executed"), combined, execRes, execErr)
		}
	case "junit-xml", "junit":
		parsed, err := parsers.ParseJUnitXML([]byte(rawReport))
		if err != nil {
			ta.Error = summarizeTestRunError("JUnit XML", err, combined, execRes, execErr)
			return ta, nil
		}
		applyParsedTestResult(ta, parsed, prev)
		if ta.Total == 0 && (execErr != nil || execRes.ExitCode != 0) {
			ta.Success = false
			ta.Error = summarizeTestRunError("JUnit XML", fmt.Errorf("no test cases executed"), combined, execRes, execErr)
		}
	default:
		ta.Error = fmt.Sprintf("unsupported test format %q", manifest.TestRunner.Format)
	}
	return ta, nil
}

func summarizeTestRunError(format string, parseErr error, combined string, execRes ExecResult, execErr error) string {
	// Detect Maven/javac compilation failures explicitly so learners see the root cause immediately.
	if strings.Contains(combined, "COMPILATION ERROR") || strings.Contains(combined, "Compilation failure") {
		if detail := extractFirstErrorLine(combined); detail != "" {
			return fmt.Sprintf("Compilation failed before tests could run: %s", detail)
		}
		return "Compilation failed before tests could run — see Console Output below."
	}
	if execErr != nil || execRes.ExitCode != 0 {
		msg := fmt.Sprintf("Test run exited before producing %s results: %v", format, parseErr)
		if detail := extractFirstErrorLine(combined); detail != "" {
			msg = fmt.Sprintf("Test run failed before producing results: %s", detail)
		} else if execErr != nil {
			msg += fmt.Sprintf(" (exec error: %v)", execErr)
		}
		return msg
	}
	return fmt.Sprintf("failed to parse %s output: %v", format, parseErr)
}

func extractFirstErrorLine(output string) string {
	for _, line := range strings.Split(output, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[ERROR] /") {
			return strings.TrimPrefix(trimmed, "[ERROR] ")
		}
	}
	for _, line := range strings.Split(output, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[ERROR] ") {
			body := strings.TrimSpace(strings.TrimPrefix(trimmed, "[ERROR] "))
			if body != "" &&
				body != "COMPILATION ERROR :" &&
				!strings.HasPrefix(body, "-> [Help") &&
				!strings.HasPrefix(body, "To see the full") &&
				!strings.HasPrefix(body, "Re-run Maven") &&
				!strings.HasPrefix(body, "For more information") &&
				!strings.HasPrefix(body, "[Help ") {
				return body
			}
		}
	}
	return ""
}

func applyParsedTestResult(ta *TestAttempt, parsed *parsers.TestResult, prev *parsers.TestResult) {
	ta.Result = parsed
	ta.Passed = parsed.Passed
	ta.Failed = parsed.Failed
	ta.Skipped = parsed.Skipped
	ta.Total = parsed.Total
	if parsed.DurationMS > 0 {
		ta.DurationMS = parsed.DurationMS
	}
	ta.Success = parsed.Success
	ta.Regressions = computeRegressions(prev, parsed)
}

func stripANSI(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		if s[i] == 0x1b && i+1 < len(s) && s[i+1] == '[' {
			i += 2
			for i < len(s) && !((s[i] >= 'a' && s[i] <= 'z') || (s[i] >= 'A' && s[i] <= 'Z')) {
				i++
			}
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func computeRegressions(prev, curr *parsers.TestResult) []string {
	if prev == nil || curr == nil {
		return []string{}
	}
	prevPassed := make(map[string]bool)
	for _, s := range prev.Suites {
		for _, tc := range s.Tests {
			if tc.Status == "passed" {
				prevPassed[s.Name+"::"+tc.FullName] = true
			}
		}
	}
	var regs []string
	for _, s := range curr.Suites {
		for _, tc := range s.Tests {
			if tc.Status == "failed" && prevPassed[s.Name+"::"+tc.FullName] {
				regs = append(regs, tc.FullName)
			}
		}
	}
	if regs == nil {
		regs = []string{}
	}
	return regs
}

func truncateText(s string, max int) string {
	t := strings.TrimSpace(s)
	if len(t) <= max {
		return t
	}
	return t[:max] + "\n... (truncated)"
}
