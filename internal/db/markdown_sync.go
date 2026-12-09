package db

import (
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

var nonAlphanumericRegex = regexp.MustCompile(`[^a-zA-Z0-9]+`)

func slugify(s string) string {
	clean := nonAlphanumericRegex.ReplaceAllString(strings.ToLower(s), "-")
	return strings.Trim(clean, "-")
}

// GenerateReportMarkdown formats a comprehensive A-F evaluation report in markdown
func GenerateReportMarkdown(p *models.Placement) string {
	var b strings.Builder

	reportNumStr := fmt.Sprintf("%03d", p.ReportNumber)
	b.WriteString(fmt.Sprintf("# [%s] %s — %s\n\n", reportNumStr, p.CompanyName, p.Role))

	// Status badge & metadata bar
	b.WriteString(fmt.Sprintf("> **Status:** `%s` | **Verdict:** `%s` | **Match Score:** `%d%%` | **CTC:** `%s`\n",
		p.Status, p.EligibilityVerdict, p.MatchScore, p.CTC))
	b.WriteString(fmt.Sprintf("> **Evaluated on:** %s | **Deadline:** %s\n\n",
		p.CreatedAt.Format("2006-01-02 15:04"), p.Deadline))

	if p.ApplyURL != "" {
		b.WriteString(fmt.Sprintf("🔗 **Application Link:** [%s](%s)\n\n", p.ApplyURL, p.ApplyURL))
	}

	b.WriteString("---\n\n")

	// Block A: Company & Role Breakdown
	b.WriteString("## Block A: Company & Role Overview\n\n")
	b.WriteString("| Attribute | Details |\n")
	b.WriteString("| :--- | :--- |\n")
	b.WriteString(fmt.Sprintf("| **Company** | %s |\n", p.CompanyName))
	b.WriteString(fmt.Sprintf("| **Role** | %s |\n", p.Role))
	b.WriteString(fmt.Sprintf("| **Job Type** | %s |\n", p.JobType))
	b.WriteString(fmt.Sprintf("| **Placement Tier** | %s |\n", p.Tier))
	b.WriteString(fmt.Sprintf("| **Location** | %s |\n", p.Location))
	b.WriteString(fmt.Sprintf("| **CTC / Package** | %s |\n", p.CTC))
	if p.Stipend != "" {
		b.WriteString(fmt.Sprintf("| **Internship Stipend** | %s |\n", p.Stipend))
	}
	b.WriteString("\n")

	// Block B: Hard Eligibility Verdict
	b.WriteString("## Block B: Hard Eligibility Verdict\n\n")
	verdictIcon := "✅"
	if p.EligibilityVerdict == models.VerdictBorderline {
		verdictIcon = "⚠️"
	} else if p.EligibilityVerdict == models.VerdictIneligible {
		verdictIcon = "❌"
	}
	b.WriteString(fmt.Sprintf("### %s **Verdict: %s**\n\n", verdictIcon, p.EligibilityVerdict))

	if len(p.EligibilityReasons) > 0 {
		b.WriteString("**Eligibility Criteria Breakdown:**\n")
		for _, reason := range p.EligibilityReasons {
			b.WriteString(fmt.Sprintf("- %s\n", reason))
		}
		b.WriteString("\n")
	}

	b.WriteString(fmt.Sprintf("- **Minimum CGPA:** `%.2f`\n", p.MinCGPA))
	if p.MinTenthPercentage > 0 {
		b.WriteString(fmt.Sprintf("- **Minimum 10th %%:** `%.1f%%`\n", p.MinTenthPercentage))
	}
	if p.MinTwelfthPercentage > 0 {
		b.WriteString(fmt.Sprintf("- **Minimum 12th %%:** `%.1f%%`\n", p.MinTwelfthPercentage))
	}
	if p.MaxActiveBacklogs != nil {
		b.WriteString(fmt.Sprintf("- **Max Active Backlogs:** `%d`\n", *p.MaxActiveBacklogs))
	}
	if len(p.AllowedDegrees) > 0 {
		b.WriteString(fmt.Sprintf("- **Eligible Degrees:** `%s`\n", strings.Join(p.AllowedDegrees, ", ")))
	}
	if len(p.AllowedBranches) > 0 {
		b.WriteString(fmt.Sprintf("- **Eligible Branches:** `%s`\n", strings.Join(p.AllowedBranches, ", ")))
	}
	if p.GraduationYear > 0 {
		b.WriteString(fmt.Sprintf("- **Graduation Batch:** `%d`\n", p.GraduationYear))
	}
	b.WriteString("\n")

	// Block C: Candidate Fit & Skill Match
	b.WriteString("## Block C: Candidate Fit & Skill Match\n\n")
	b.WriteString(fmt.Sprintf("**Match Score:** `%d / 100`\n\n", p.MatchScore))

	if len(p.MatchingSkills) > 0 {
		b.WriteString("### 🟢 Matching Skills (In Your Profile)\n")
		for _, s := range p.MatchingSkills {
			b.WriteString(fmt.Sprintf("- %s\n", s))
		}
		b.WriteString("\n")
	}

	if len(p.MissingSkills) > 0 {
		b.WriteString("### 🔴 Missing / Focus Areas\n")
		for _, s := range p.MissingSkills {
			b.WriteString(fmt.Sprintf("- %s\n", s))
		}
		b.WriteString("\n")
	}

	// Block D: Selection Rounds & Intelligence
	if len(p.SelectionRounds) > 0 || p.OADate != "" || p.InterviewDate != "" || p.FollowUpDate != "" || p.ContactPerson != "" || p.ContactEmail != "" || p.RoundNotes != "" {
		b.WriteString("## Block D: Selection Process & Rounds\n\n")
		if p.OADate != "" {
			b.WriteString(fmt.Sprintf("- 📝 **Online Assessment (OA):** %s\n", p.OADate))
		}
		if p.InterviewDate != "" {
			b.WriteString(fmt.Sprintf("- 💼 **Interviews:** %s\n", p.InterviewDate))
		}
		if p.FollowUpDate != "" {
			b.WriteString(fmt.Sprintf("- ⏰ **Follow-up Date:** %s\n", p.FollowUpDate))
		}
		if p.ContactPerson != "" || p.ContactEmail != "" {
			b.WriteString(fmt.Sprintf("- 👤 **Contact:** %s %s\n", p.ContactPerson, p.ContactEmail))
		}
		if len(p.SelectionRounds) > 0 {
			b.WriteString("\n**Hiring Stages:**\n")
			for i, round := range p.SelectionRounds {
				b.WriteString(fmt.Sprintf("%d. %s\n", i+1, round))
			}
			b.WriteString("\n")
		}
		if strings.TrimSpace(p.RoundNotes) != "" {
			b.WriteString("**Round Notes:**\n")
			b.WriteString(p.RoundNotes + "\n\n")
		}
	}

	// Block E: High-Yield Preparation Roadmap
	if len(p.PrepInsights) > 0 {
		b.WriteString("## Block E: High-Yield Preparation Roadmap\n\n")
		for _, tip := range p.PrepInsights {
			b.WriteString(fmt.Sprintf("- 💡 %s\n", tip))
		}
		b.WriteString("\n")
	}

	// Block F: Personal Notes
	b.WriteString("## Notes & Application Journal\n\n")
	if p.Source != "" {
		b.WriteString(fmt.Sprintf("- **Source:** %s\n", p.Source))
	}
	if p.RejectionReason != "" {
		b.WriteString(fmt.Sprintf("- **Rejection Reason:** %s\n", p.RejectionReason))
	}
	if strings.TrimSpace(p.Notes) != "" {
		b.WriteString("\n" + p.Notes + "\n\n")
	} else {
		b.WriteString("\n_No personal notes recorded yet. Use `placement notes` or the web dashboard to add comments._\n\n")
	}

	// Original Message Archive
	if strings.TrimSpace(p.RawMessage) != "" {
		b.WriteString("<details>\n<summary>📥 <b>Archived Broadcast Notice</b></summary>\n\n```text\n")
		b.WriteString(p.RawMessage)
		b.WriteString("\n```\n</details>\n")
	}

	return b.String()
}

// WriteReportFile writes reports/NNN-{company}-{date}.md
func WriteReportFile(p *models.Placement, reportsDir string) (string, error) {
	if err := os.MkdirAll(reportsDir, 0755); err != nil {
		return "", fmt.Errorf("failed to create reports directory: %w", err)
	}

	reportNumStr := fmt.Sprintf("%03d", p.ReportNumber)
	dateStr := p.CreatedAt.Format("2006-01-02")
	companySlug := slugify(p.CompanyName)
	roleSlug := slugify(p.Role)

	filename := fmt.Sprintf("%s-%s-%s-%s.md", reportNumStr, companySlug, roleSlug, dateStr)
	filePath := filepath.Join(reportsDir, filename)

	content := GenerateReportMarkdown(p)
	if err := os.WriteFile(filePath, []byte(content), 0644); err != nil {
		return "", fmt.Errorf("failed to write report markdown: %w", err)
	}

	return filePath, nil
}

// UpdateApplicationsMarkdown rewrites data/applications.md as the canonical tracker table
func RenderApplicationsMarkdown(tablePath string, placements []models.Placement, updatedAt time.Time) string {
	// Sort placements by ReportNumber descending (newest first)
	sort.Slice(placements, func(i, j int) bool {
		return placements[i].ReportNumber > placements[j].ReportNumber
	})

	var b strings.Builder
	b.WriteString("# Campus Placement Applications Tracker\n\n")
	b.WriteString("> Canonical human-readable table of all evaluated campus recruitment drives.\n")
	b.WriteString(fmt.Sprintf("> Total Drives: **%d** | Last Updated: `%s`\n\n",
		len(placements), updatedAt.Format("2006-01-02 15:04:05")))

	b.WriteString("| # | Company | Role | Tier | CTC | Verdict | Match | Status | Deadline | Apply Link | Report |\n")
	b.WriteString("| :---: | :--- | :--- | :---: | :--- | :---: | :---: | :---: | :--- | :---: | :---: |\n")

	for _, p := range placements {
		applyLink := "-"
		if p.ApplyURL != "" {
			applyLink = fmt.Sprintf("[Link](%s)", p.ApplyURL)
		}

		reportLink := "-"
		if p.ReportPath != "" {
			if linkTarget := normalizeReportLink(tablePath, p.ReportPath); linkTarget != "" {
				reportLink = fmt.Sprintf("[Report](%s)", linkTarget)
			}
		}

		deadlineStr := p.Deadline
		if deadlineStr == "" {
			deadlineStr = "-"
		}

		b.WriteString(fmt.Sprintf("| %03d | **%s** | %s | %s | %s | `%s` | %s | **%s** | %s | %s | %s |\n",
			p.ReportNumber,
			strings.ReplaceAll(p.CompanyName, "|", "-"),
			strings.ReplaceAll(p.Role, "|", "-"),
			p.Tier,
			p.CTC,
			string(p.EligibilityVerdict),
			fmt.Sprintf("%d%%", p.MatchScore),
			p.Status,
			deadlineStr,
			applyLink,
			reportLink,
		))
	}
	return b.String()
}

func reportBaseName(raw string) string {
	normalized := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	if normalized == "" || normalized == "." || normalized == "/" {
		return ""
	}
	return path.Base(normalized)
}

func normalizeReportLink(tablePath, rawReportPath string) string {
	trimmed := strings.TrimSpace(rawReportPath)
	if trimmed == "" {
		return ""
	}
	slash := strings.TrimPrefix(strings.ReplaceAll(trimmed, "\\", "/"), "./")
	if strings.HasPrefix(slash, "reports/") {
		return "../" + slash
	}
	tableDir := filepath.Dir(tablePath)
	baseDir := filepath.Dir(tableDir)
	if filepath.IsAbs(trimmed) {
		if relToBase, err := filepath.Rel(baseDir, trimmed); err == nil && !strings.HasPrefix(relToBase, "..") && !filepath.IsAbs(relToBase) {
			if rel, err := filepath.Rel(tableDir, trimmed); err == nil {
				return filepath.ToSlash(rel)
			}
		}
	}
	base := reportBaseName(trimmed)
	if base == "" {
		return ""
	}
	return "../reports/" + base
}

func UpdateApplicationsMarkdown(tablePath string, placements []models.Placement) error {
	dir := filepath.Dir(tablePath)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return fmt.Errorf("failed to create directory: %w", err)
	}
	content := RenderApplicationsMarkdown(tablePath, placements, time.Now())
	return os.WriteFile(tablePath, []byte(content), 0644)
}

// AppendStatusLog writes an append-only entry to data/status-log.tsv
func AppendStatusLog(tsvPath string, entry models.StatusLogEntry) error {
	dir := filepath.Dir(tsvPath)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return fmt.Errorf("failed to create directory: %w", err)
	}

	fileExisted := true
	if _, err := os.Stat(tsvPath); os.IsNotExist(err) {
		fileExisted = false
	}

	f, err := os.OpenFile(tsvPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0644)
	if err != nil {
		return fmt.Errorf("failed to open status log: %w", err)
	}
	defer f.Close()

	if !fileExisted {
		// Header line
		_, _ = f.WriteString("id\tplacement_id\tdate\tfrom\tto\tsource\tnote\n")
	}

	line := fmt.Sprintf("%d\t%d\t%s\t%s\t%s\t%s\t%s\n",
		entry.ID,
		entry.PlacementID,
		entry.ChangedAt.Format(time.RFC3339),
		entry.FromStatus,
		entry.ToStatus,
		entry.Source,
		strings.ReplaceAll(entry.Note, "\t", " "),
	)

	_, err = f.WriteString(line)
	return err
}

// StringSliceToJSON helper
func StringSliceToJSON(slice []string) string {
	if len(slice) == 0 {
		return "[]"
	}
	b, err := json.Marshal(slice)
	if err != nil {
		return "[]"
	}
	return string(b)
}

// JSONToStringSlice helper
func JSONToStringSlice(raw string) []string {
	if raw == "" {
		return []string{}
	}
	var res []string
	if err := json.Unmarshal([]byte(raw), &res); err != nil {
		return []string{}
	}
	return res
}
