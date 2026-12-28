package codinglab

import (
	"fmt"
	"strings"
	"time"
)

// GenerateReport renders a deterministic Markdown summary of a completed Coding Lab session.
func GenerateReport(sess *Session, attempts []*TestAttempt, patch string, untracked []string) string {
	var b strings.Builder

	fmt.Fprintf(&b, "# Coding Lab Report — %s (%s)\n\n", sess.ChallengeTitle, sess.ChallengeVersion)
	fmt.Fprintf(&b, "- **Session ID:** `%s`\n", sess.ID)
	fmt.Fprintf(&b, "- **Challenge:** `%s@%s`\n", sess.ChallengeID, sess.ChallengeVersion)
	fmt.Fprintf(&b, "- **Final State:** `%s`\n", sess.State)

	durUsed := "N/A"
	if sess.StartedAt != nil {
		end := time.Now().UTC()
		if sess.SubmittedAt != nil {
			end = *sess.SubmittedAt
		}
		used := end.Sub(*sess.StartedAt)
		if used < 0 {
			used = 0
		}
		durUsed = formatDuration(used)
	}
	fmt.Fprintf(&b, "- **Time Used:** %s (limit: %dm)\n", durUsed, sess.DurationMinutes)
	if sess.SubmittedAt != nil {
		fmt.Fprintf(&b, "- **Submitted At:** %s\n", sess.SubmittedAt.UTC().Format(time.RFC3339))
	}

	var latest *TestAttempt
	var firstPass *TestAttempt
	for _, a := range attempts {
		latest = a
		if firstPass == nil && isAllPassAttempt(a) {
			firstPass = a
		}
	}

	if firstPass != nil && sess.StartedAt != nil {
		ttfp := firstPass.CreatedAt.Sub(*sess.StartedAt)
		if ttfp < 0 {
			ttfp = 0
		}
		fmt.Fprintf(&b, "- **Time to First All-Pass:** %s (attempt #%d)\n", formatDuration(ttfp), firstPass.Attempt)
	} else {
		b.WriteString("- **Time to First All-Pass:** Not reached\n")
	}

	b.WriteString("\n## Final Test Results\n\n")
	if latest == nil {
		b.WriteString("_No test runs were recorded for this session._\n")
	} else if latest.Error != "" {
		fmt.Fprintf(&b, "- **Attempt:** #%d\n", latest.Attempt)
		fmt.Fprintf(&b, "- **Error:** %s\n", latest.Error)
	} else {
		status := "FAIL"
		if isAllPassAttempt(latest) {
			status = "PASS"
		}
		fmt.Fprintf(&b, "- **Result:** **%s** (%d passed, %d failed, %d skipped / %d total in %dms)\n",
			status, latest.Passed, latest.Failed, latest.Skipped, latest.Total, latest.DurationMS)
		if latest.Result != nil && latest.Result.FailedSuites > 0 {
			fmt.Fprintf(&b, "- **Failed Suites:** %d (some suites failed to compile or run)\n", latest.Result.FailedSuites)
		}

		var failing []string
		if latest.Result != nil {
			for _, suite := range latest.Result.Suites {
				for _, tc := range suite.Tests {
					if tc.Status == "failed" {
						failing = append(failing, fmt.Sprintf("`%s` — %s", suite.Name, tc.FullName))
					}
				}
			}
		}
		if len(failing) > 0 {
			b.WriteString("\n### Failing Tests\n\n")
			for _, f := range failing {
				fmt.Fprintf(&b, "- %s\n", f)
			}
		}
	}

	b.WriteString("\n## Attempt History\n\n")
	if len(attempts) == 0 {
		b.WriteString("_No attempts recorded._\n")
	} else {
		b.WriteString("| Attempt | Passed | Failed | Skipped | Duration | Regressions |\n")
		b.WriteString("| ---: | ---: | ---: | ---: | ---: | --- |\n")
		for _, a := range attempts {
			regs := "—"
			if len(a.Regressions) > 0 {
				regs = strings.Join(a.Regressions, "; ")
			}
			fmt.Fprintf(&b, "| #%d | %d | %d | %d | %dms | %s |\n",
				a.Attempt, a.Passed, a.Failed, a.Skipped, a.DurationMS, regs)
		}
	}

	b.WriteString("\n## Changed Files\n\n")
	changed := parseChangedFilesFromPatch(patch)
	if len(changed) == 0 && len(untracked) == 0 {
		b.WriteString("_No code changes detected relative to baseline._\n")
	} else {
		for _, f := range changed {
			fmt.Fprintf(&b, "- `%s` (modified)\n", f)
		}
		for _, f := range untracked {
			fmt.Fprintf(&b, "- `%s` (new/untracked)\n", f)
		}
	}

	return b.String()
}

func isAllPassAttempt(a *TestAttempt) bool {
	if a == nil || a.Total <= 0 || a.Failed > 0 || a.Error != "" {
		return false
	}
	if a.Result != nil && (a.Result.FailedSuites > 0 || !a.Result.Success) {
		return false
	}
	return true
}

func parseChangedFilesFromPatch(patch string) []string {
	seen := make(map[string]bool)
	var out []string
	for _, line := range strings.Split(patch, "\n") {
		if !strings.HasPrefix(line, "diff --git ") {
			continue
		}
		parts := strings.Fields(line)
		if len(parts) < 4 {
			continue
		}
		name := strings.TrimPrefix(parts[3], "b/")
		if name != "" && !seen[name] {
			seen[name] = true
			out = append(out, name)
		}
	}
	return out
}

func formatDuration(d time.Duration) string {
	d = d.Round(time.Second)
	m := int(d / time.Minute)
	s := int((d % time.Minute) / time.Second)
	if m >= 60 {
		h := m / 60
		m = m % 60
		return fmt.Sprintf("%dh %dm %ds", h, m, s)
	}
	if m > 0 {
		return fmt.Sprintf("%dm %ds", m, s)
	}
	return fmt.Sprintf("%ds", s)
}
