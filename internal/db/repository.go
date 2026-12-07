package db

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

type Repository struct {
	db      *DB
	baseDir string
}

func NewRepository(database *DB, baseDir string) *Repository {
	return &Repository{
		db:      database,
		baseDir: baseDir,
	}
}

func (r *Repository) GetNextReportNumber() (int, error) {
	var nextNum int
	err := r.db.QueryRow("SELECT COALESCE(MAX(report_number), 0) + 1 FROM placements").Scan(&nextNum)
	if err != nil {
		return 1, err
	}
	return nextNum, nil
}

func (r *Repository) AddPlacement(p *models.Placement, source string) (*models.Placement, error) {
	// Basic duplicate detection: same company+role (case-insensitive) with same deadline or URL.
	if existingID, dup := r.findPossibleDuplicate(p); dup {
		return nil, fmt.Errorf("possible duplicate: similar placement already exists (id=%d, company=%s, role=%s). Use a different role/deadline or delete the existing entry first", existingID, p.CompanyName, p.Role)
	}
	if p.ReportNumber <= 0 {
		nextNum, err := r.GetNextReportNumber()
		if err != nil {
			return nil, fmt.Errorf("failed to get next report number: %w", err)
		}
		p.ReportNumber = nextNum
	}

	now := time.Now()
	if p.CreatedAt.IsZero() {
		p.CreatedAt = now
	}
	p.UpdatedAt = now

	if p.Status == "" {
		p.Status = models.StatusDiscovered
	}
	if p.EligibilityVerdict == "" {
		p.EligibilityVerdict = models.VerdictEligible
	}
	if p.Tier == "" {
		p.Tier = "Dream"
	}
	if source == "" {
		source = "agent"
	}

	// 1. Write the markdown report file
	reportsDir := filepath.Join(r.baseDir, "reports")
	reportPath, err := WriteReportFile(p, reportsDir)
	if err != nil {
		return nil, fmt.Errorf("failed to write report markdown: %w", err)
	}
	p.ReportPath = reportPath

	if p.Source == "" {
		p.Source = source
	}
	// 2. Insert into SQLite placements table
	query := `
	INSERT INTO placements (
		report_number, company_name, role, job_type, tier, location,
		ctc, ctc_numeric, stipend, eligibility_verdict, eligibility_reasons,
		min_cgpa, allowed_branches, graduation_year, match_score,
		matching_skills, missing_skills, prep_insights, selection_rounds,
		deadline, oa_date, interview_date, apply_url, raw_message,
		status, notes, source, contact_person, contact_email, follow_up_date, rejection_reason, round_notes,
		report_path, uploaded_files_path, created_at, updated_at
	) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`
	res, err := r.db.Exec(query,
		p.ReportNumber, p.CompanyName, p.Role, p.JobType, p.Tier, p.Location,
		p.CTC, p.CTCNumeric, p.Stipend, string(p.EligibilityVerdict), StringSliceToJSON(p.EligibilityReasons),
		p.MinCGPA, StringSliceToJSON(p.AllowedBranches), p.GraduationYear, p.MatchScore,
		StringSliceToJSON(p.MatchingSkills), StringSliceToJSON(p.MissingSkills),
		StringSliceToJSON(p.PrepInsights), StringSliceToJSON(p.SelectionRounds),
		p.Deadline, p.OADate, p.InterviewDate, p.ApplyURL, p.RawMessage,
		string(p.Status), p.Notes, p.Source, p.ContactPerson, p.ContactEmail, p.FollowUpDate, p.RejectionReason, p.RoundNotes,
		p.ReportPath, p.UploadedFilesPath, p.CreatedAt, p.UpdatedAt,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to insert placement in database: %w", err)
	}

	id, err := res.LastInsertId()
	if err != nil {
		return nil, fmt.Errorf("failed to get last insert id: %w", err)
	}
	p.ID = id

	// 3. Insert status log
	statusQuery := `
	INSERT INTO status_history (placement_id, from_status, to_status, changed_at, source, note)
	VALUES (?, ?, ?, ?, ?, ?)
	`
	_, _ = r.db.Exec(statusQuery, p.ID, "-", string(p.Status), now, source, "Initial placement registration")

	// 4. Append to status-log.tsv
	tsvPath := filepath.Join(r.baseDir, "data", "status-log.tsv")
	_ = AppendStatusLog(tsvPath, models.StatusLogEntry{
		ID:          p.ID,
		PlacementID: p.ID,
		FromStatus:  "-",
		ToStatus:    string(p.Status),
		ChangedAt:   now,
		Source:      source,
		Note:        "Initial placement registration",
	})

	// 5. Update applications.md table
	_ = r.SyncAllToMarkdown()

	return p, nil
}

func (r *Repository) GetPlacement(id int64) (*models.Placement, error) {
	query := `SELECT id, report_number, company_name, role, job_type, tier, location,
		ctc, ctc_numeric, stipend, eligibility_verdict, eligibility_reasons,
		min_cgpa, allowed_branches, graduation_year, match_score,
		matching_skills, missing_skills, prep_insights, selection_rounds,
		deadline, oa_date, interview_date, apply_url, raw_message,
		status, notes, source, contact_person, contact_email, follow_up_date, rejection_reason, round_notes,
		report_path, uploaded_files_path, created_at, updated_at
	FROM placements WHERE id = ?`

	var p models.Placement
	var eligReasons, allowedBranches, matchingSkills, missingSkills, prepInsights, selectionRounds string
	var verdict, status string

	row := r.db.QueryRow(query, id)
	err := row.Scan(
		&p.ID, &p.ReportNumber, &p.CompanyName, &p.Role, &p.JobType, &p.Tier, &p.Location,
		&p.CTC, &p.CTCNumeric, &p.Stipend, &verdict, &eligReasons,
		&p.MinCGPA, &allowedBranches, &p.GraduationYear, &p.MatchScore,
		&matchingSkills, &missingSkills, &prepInsights, &selectionRounds,
		&p.Deadline, &p.OADate, &p.InterviewDate, &p.ApplyURL, &p.RawMessage,
		&status, &p.Notes, &p.Source, &p.ContactPerson, &p.ContactEmail, &p.FollowUpDate, &p.RejectionReason, &p.RoundNotes,
		&p.ReportPath, &p.UploadedFilesPath, &p.CreatedAt, &p.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}

	p.EligibilityVerdict = models.EligibilityVerdict(verdict)
	p.Status = models.PlacementStatus(status)
	p.EligibilityReasons = JSONToStringSlice(eligReasons)
	p.AllowedBranches = JSONToStringSlice(allowedBranches)
	p.MatchingSkills = JSONToStringSlice(matchingSkills)
	p.MissingSkills = JSONToStringSlice(missingSkills)
	p.PrepInsights = JSONToStringSlice(prepInsights)
	p.SelectionRounds = JSONToStringSlice(selectionRounds)

	return &p, nil
}

func (r *Repository) ListPlacements(statusFilter string, search string) ([]models.Placement, error) {
	query := `SELECT id, report_number, company_name, role, job_type, tier, location,
		ctc, ctc_numeric, stipend, eligibility_verdict, eligibility_reasons,
		min_cgpa, allowed_branches, graduation_year, match_score,
		matching_skills, missing_skills, prep_insights, selection_rounds,
		deadline, oa_date, interview_date, apply_url, raw_message,
		status, notes, source, contact_person, contact_email, follow_up_date, rejection_reason, round_notes,
		report_path, uploaded_files_path, created_at, updated_at
	FROM placements WHERE 1=1`

	var args []interface{}
	if statusFilter != "" && statusFilter != "All" {
		query += " AND status = ?"
		args = append(args, statusFilter)
	}

	if search != "" {
		searchTerm := "%" + strings.ToLower(search) + "%"
		query += " AND (LOWER(company_name) LIKE ? OR LOWER(role) LIKE ? OR LOWER(matching_skills) LIKE ?)"
		args = append(args, searchTerm, searchTerm, searchTerm)
	}

	query += " ORDER BY report_number DESC"

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var placements []models.Placement
	for rows.Next() {
		var p models.Placement
		var eligReasons, allowedBranches, matchingSkills, missingSkills, prepInsights, selectionRounds string
		var verdict, status string

		err := rows.Scan(
			&p.ID, &p.ReportNumber, &p.CompanyName, &p.Role, &p.JobType, &p.Tier, &p.Location,
			&p.CTC, &p.CTCNumeric, &p.Stipend, &verdict, &eligReasons,
			&p.MinCGPA, &allowedBranches, &p.GraduationYear, &p.MatchScore,
			&matchingSkills, &missingSkills, &prepInsights, &selectionRounds,
			&p.Deadline, &p.OADate, &p.InterviewDate, &p.ApplyURL, &p.RawMessage,
			&status, &p.Notes, &p.Source, &p.ContactPerson, &p.ContactEmail, &p.FollowUpDate, &p.RejectionReason, &p.RoundNotes,
			&p.ReportPath, &p.UploadedFilesPath, &p.CreatedAt, &p.UpdatedAt,
		)
		if err != nil {
			return nil, err
		}

		p.EligibilityVerdict = models.EligibilityVerdict(verdict)
		p.Status = models.PlacementStatus(status)
		p.EligibilityReasons = JSONToStringSlice(eligReasons)
		p.AllowedBranches = JSONToStringSlice(allowedBranches)
		p.MatchingSkills = JSONToStringSlice(matchingSkills)
		p.MissingSkills = JSONToStringSlice(missingSkills)
		p.PrepInsights = JSONToStringSlice(prepInsights)
		p.SelectionRounds = JSONToStringSlice(selectionRounds)

		placements = append(placements, p)
	}

	return placements, nil
}

func (r *Repository) UpdateStatus(id int64, newStatus models.PlacementStatus, note string, source string) error {
	p, err := r.GetPlacement(id)
	if err != nil {
		return fmt.Errorf("placement not found: %w", err)
	}

	oldStatus := p.Status
	if oldStatus == newStatus {
		return nil
	}

	now := time.Now()
	_, err = r.db.Exec("UPDATE placements SET status = ?, updated_at = ? WHERE id = ?", string(newStatus), now, id)
	if err != nil {
		return fmt.Errorf("failed to update status: %w", err)
	}

	if source == "" {
		source = "user"
	}

	_, _ = r.db.Exec("INSERT INTO status_history (placement_id, from_status, to_status, changed_at, source, note) VALUES (?, ?, ?, ?, ?, ?)",
		id, string(oldStatus), string(newStatus), now, source, note)

	tsvPath := filepath.Join(r.baseDir, "data", "status-log.tsv")
	_ = AppendStatusLog(tsvPath, models.StatusLogEntry{
		ID:          id,
		PlacementID: id,
		FromStatus:  string(oldStatus),
		ToStatus:    string(newStatus),
		ChangedAt:   now,
		Source:      source,
		Note:        note,
	})

	// Refresh markdown report and tracker table
	p.Status = newStatus
	p.UpdatedAt = now
	reportsDir := filepath.Join(r.baseDir, "reports")
	_, _ = WriteReportFile(p, reportsDir)
	_ = r.SyncAllToMarkdown()

	return nil
}

func (r *Repository) UpdateNotes(id int64, notes string) error {
	p, err := r.GetPlacement(id)
	if err != nil {
		return fmt.Errorf("placement not found: %w", err)
	}

	now := time.Now()
	_, err = r.db.Exec("UPDATE placements SET notes = ?, updated_at = ? WHERE id = ?", notes, now, id)
	if err != nil {
		return fmt.Errorf("failed to update notes: %w", err)
	}

	p.Notes = notes
	p.UpdatedAt = now
	reportsDir := filepath.Join(r.baseDir, "reports")
	_, _ = WriteReportFile(p, reportsDir)

	return nil
}

func (r *Repository) DeletePlacement(id int64) error {
	_, err := r.db.Exec("DELETE FROM placements WHERE id = ?", id)
	if err != nil {
		return err
	}
	return r.SyncAllToMarkdown()
}


type StatusHistoryEntry struct {
	Status    string `json:"status"`
	From      string `json:"from_status,omitempty"`
	Note      string `json:"note,omitempty"`
	Source    string `json:"source,omitempty"`
	CreatedAt string `json:"created_at"`
}

func (r *Repository) GetStatusHistory(placementID int64) ([]StatusHistoryEntry, error) {
	rows, err := r.db.Query(`
		SELECT to_status, from_status, note, source, changed_at
		FROM status_history
		WHERE placement_id = ?
		ORDER BY changed_at DESC, id DESC
	`, placementID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []StatusHistoryEntry{}
	for rows.Next() {
		var e StatusHistoryEntry
		if err := rows.Scan(&e.Status, &e.From, &e.Note, &e.Source, &e.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
func (r *Repository) GetMetrics() (*models.PlacementMetrics, error) {
	placements, err := r.ListPlacements("All", "")
	if err != nil {
		return nil, err
	}

	m := &models.PlacementMetrics{
		TotalDrives: len(placements),
		TopSkills:   []models.SkillFrequency{},
	}

	skillMap := make(map[string]int)
	var totalCTC float64
	var ctcCount int

	for _, p := range placements {
		switch p.Status {
		case models.StatusApplied:
			m.AppliedCount++
		case models.StatusOA:
			m.OACount++
		case models.StatusInterview:
			m.InterviewCount++
		case models.StatusOffer:
			m.OfferCount++
		case models.StatusRejected:
			m.RejectedCount++
		}

		if p.EligibilityVerdict == models.VerdictEligible {
			m.EligibleCount++
		}

		if p.CTCNumeric > 0 {
			totalCTC += p.CTCNumeric
			ctcCount++
			if p.CTCNumeric > m.MaxCTC {
				m.MaxCTC = p.CTCNumeric
			}
		}

		for _, s := range p.MatchingSkills {
			skillMap[strings.TrimSpace(s)]++
		}
		for _, s := range p.MissingSkills {
			skillMap[strings.TrimSpace(s)]++
		}
	}

	if ctcCount > 0 {
		m.AvgCTC = totalCTC / float64(ctcCount)
	}

	for skill, count := range skillMap {
		if skill != "" {
			m.TopSkills = append(m.TopSkills, models.SkillFrequency{
				Skill: skill,
				Count: count,
			})
		}
	}

	return m, nil
}

func (r *Repository) SyncAllToMarkdown() error {
	placements, err := r.ListPlacements("All", "")
	if err != nil {
		return err
	}
	tablePath := filepath.Join(r.baseDir, "data", "applications.md")
	return UpdateApplicationsMarkdown(tablePath, placements)
}

func (r *Repository) findPossibleDuplicate(p *models.Placement) (int64, bool) {
	company := strings.TrimSpace(strings.ToLower(p.CompanyName))
	role := strings.TrimSpace(strings.ToLower(p.Role))
	if company == "" || role == "" {
		return 0, false
	}
	rows, err := r.db.Query(`SELECT id, company_name, role, deadline, apply_url FROM placements`)
	if err != nil {
		return 0, false
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var c, role2, deadline, url string
		if err := rows.Scan(&id, &c, &role2, &deadline, &url); err != nil {
			continue
		}
		if strings.TrimSpace(strings.ToLower(c)) != company || strings.TrimSpace(strings.ToLower(role2)) != role {
			continue
		}
		// same company+role: flag if URL matches, or deadline matches, or both empty
		urlMatch := strings.TrimSpace(p.ApplyURL) != "" && strings.EqualFold(strings.TrimSpace(p.ApplyURL), strings.TrimSpace(url))
		deadlineMatch := strings.TrimSpace(p.Deadline) != "" && strings.EqualFold(strings.TrimSpace(p.Deadline), strings.TrimSpace(deadline))
		bothNoKey := strings.TrimSpace(p.ApplyURL) == "" && strings.TrimSpace(p.Deadline) == "" && strings.TrimSpace(url) == "" && strings.TrimSpace(deadline) == ""
		if urlMatch || deadlineMatch || bothNoKey {
			return id, true
		}
	}
	return 0, false
}

func (r *Repository) SyncCheck() error {
	placements, err := r.ListPlacements("All", "")
	if err != nil {
		return err
	}
	tablePath := filepath.Join(r.baseDir, "data", "applications.md")
	actual, err := os.ReadFile(tablePath)
	if err != nil {
		return fmt.Errorf("cannot read %s: %w", tablePath, err)
	}
	// Compare ignoring the Last Updated timestamp line.
	normalize := func(s string) string {
		lines := strings.Split(s, "\n")
		out := make([]string, 0, len(lines))
		for _, line := range lines {
			if strings.HasPrefix(line, "> Total Drives:") {
				continue
			}
			out = append(out, strings.TrimRight(line, " "))
		}
		return strings.TrimSpace(strings.Join(out, "\n"))
	}
	expected := RenderApplicationsMarkdown(tablePath, placements, time.Unix(0, 0))
	if normalize(string(actual)) != normalize(expected) {
		return fmt.Errorf("applications.md is out of sync with database; run: placement sync")
	}
	return nil
}

func (r *Repository) UpdatePlacementDetails(id int64, p *models.Placement) error {
	now := time.Now()
	_, err := r.db.Exec(`UPDATE placements SET company_name=?, role=?, job_type=?, tier=?, location=?, ctc=?, ctc_numeric=?, stipend=?, eligibility_verdict=?, min_cgpa=?, graduation_year=?, match_score=?, deadline=?, oa_date=?, interview_date=?, apply_url=?, status=?, notes=?, source=?, contact_person=?, contact_email=?, follow_up_date=?, rejection_reason=?, round_notes=?, updated_at=? WHERE id=?`,
		p.CompanyName, p.Role, p.JobType, p.Tier, p.Location, p.CTC, p.CTCNumeric, p.Stipend, string(p.EligibilityVerdict), p.MinCGPA, p.GraduationYear, p.MatchScore, p.Deadline, p.OADate, p.InterviewDate, p.ApplyURL, string(p.Status), p.Notes, p.Source, p.ContactPerson, p.ContactEmail, p.FollowUpDate, p.RejectionReason, p.RoundNotes, now, id)
	if err != nil {
		return err
	}
	updated, err := r.GetPlacement(id)
	if err != nil {
		return err
	}
	reportsDir := filepath.Join(r.baseDir, "reports")
	_, _ = WriteReportFile(updated, reportsDir)
	return r.SyncAllToMarkdown()
}
