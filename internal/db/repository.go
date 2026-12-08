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
	return r.insertPlacement(p, source)
}

// UpsertPlacement updates an existing placement if p.ID > 0 or if a matching
// company+role drive already exists, otherwise inserts a new placement.
// Returns the saved placement, whether an existing drive was updated, and any error.
func (r *Repository) UpsertPlacement(p *models.Placement, source string) (*models.Placement, bool, error) {
	if p.ID > 0 {
		updated, err := r.MergeUpdatePlacement(p.ID, p, source)
		return updated, err == nil, err
	}
	if existingID, ok := r.findMatchingPlacement(p); ok {
		updated, err := r.MergeUpdatePlacement(existingID, p, source)
		return updated, err == nil, err
	}
	created, err := r.insertPlacement(p, source)
	return created, false, err
}

func (r *Repository) insertPlacement(p *models.Placement, source string) (*models.Placement, error) {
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

func (r *Repository) findMatchingPlacement(p *models.Placement) (int64, bool) {
	company := strings.TrimSpace(strings.ToLower(p.CompanyName))
	role := strings.TrimSpace(strings.ToLower(p.Role))
	if company == "" || role == "" {
		return 0, false
	}
	rows, err := r.db.Query(`SELECT id, company_name, role, deadline, apply_url, graduation_year FROM placements ORDER BY id DESC`)
	if err != nil {
		return 0, false
	}
	defer rows.Close()

	var fallbackID int64
	for rows.Next() {
		var id int64
		var c, role2, deadline, url string
		var gradYear int
		if err := rows.Scan(&id, &c, &role2, &deadline, &url, &gradYear); err != nil {
			continue
		}
		if strings.TrimSpace(strings.ToLower(c)) != company || strings.TrimSpace(strings.ToLower(role2)) != role {
			continue
		}
		if p.GraduationYear > 0 && gradYear > 0 && p.GraduationYear != gradYear {
			continue
		}
		urlMatch := strings.TrimSpace(p.ApplyURL) != "" && strings.EqualFold(strings.TrimSpace(p.ApplyURL), strings.TrimSpace(url))
		deadlineMatch := strings.TrimSpace(p.Deadline) != "" && strings.EqualFold(strings.TrimSpace(p.Deadline), strings.TrimSpace(deadline))
		if urlMatch || deadlineMatch {
			return id, true
		}
		if fallbackID == 0 {
			fallbackID = id
		}
	}
	if fallbackID > 0 {
		return fallbackID, true
	}
	return 0, false
}

// MergeUpdatePlacement updates an existing placement record, merging non-empty
// incoming fields over existing values, logging any status transition, and
// refreshing the markdown report and applications.md.
func (r *Repository) MergeUpdatePlacement(id int64, incoming *models.Placement, source string) (*models.Placement, error) {
	existing, err := r.GetPlacement(id)
	if err != nil {
		return nil, fmt.Errorf("placement not found: %w", err)
	}

	merged := *existing
	pick := func(cur, next string) string {
		if strings.TrimSpace(next) != "" {
			return next
		}
		return cur
	}

	merged.CompanyName = pick(merged.CompanyName, incoming.CompanyName)
	merged.Role = pick(merged.Role, incoming.Role)
	merged.JobType = pick(merged.JobType, incoming.JobType)
	merged.Tier = pick(merged.Tier, incoming.Tier)
	merged.Location = pick(merged.Location, incoming.Location)
	merged.CTC = pick(merged.CTC, incoming.CTC)
	if incoming.CTCNumeric > 0 {
		merged.CTCNumeric = incoming.CTCNumeric
	}
	merged.Stipend = pick(merged.Stipend, incoming.Stipend)
	if incoming.EligibilityVerdict != "" {
		merged.EligibilityVerdict = incoming.EligibilityVerdict
	}
	if len(incoming.EligibilityReasons) > 0 {
		merged.EligibilityReasons = incoming.EligibilityReasons
	}
	if incoming.MinCGPA > 0 {
		merged.MinCGPA = incoming.MinCGPA
	}
	if len(incoming.AllowedBranches) > 0 {
		merged.AllowedBranches = incoming.AllowedBranches
	}
	if incoming.GraduationYear > 0 {
		merged.GraduationYear = incoming.GraduationYear
	}
	if incoming.MatchScore > 0 {
		merged.MatchScore = incoming.MatchScore
	}
	if len(incoming.MatchingSkills) > 0 {
		merged.MatchingSkills = incoming.MatchingSkills
	}
	if len(incoming.MissingSkills) > 0 {
		merged.MissingSkills = incoming.MissingSkills
	}
	if len(incoming.PrepInsights) > 0 {
		merged.PrepInsights = incoming.PrepInsights
	}
	if len(incoming.SelectionRounds) > 0 {
		merged.SelectionRounds = incoming.SelectionRounds
	}
	merged.Deadline = pick(merged.Deadline, incoming.Deadline)
	merged.OADate = pick(merged.OADate, incoming.OADate)
	merged.InterviewDate = pick(merged.InterviewDate, incoming.InterviewDate)
	merged.ApplyURL = pick(merged.ApplyURL, incoming.ApplyURL)
	merged.RawMessage = pick(merged.RawMessage, incoming.RawMessage)
	merged.Notes = pick(merged.Notes, incoming.Notes)
	merged.Source = pick(merged.Source, incoming.Source)
	merged.ContactPerson = pick(merged.ContactPerson, incoming.ContactPerson)
	merged.ContactEmail = pick(merged.ContactEmail, incoming.ContactEmail)
	merged.FollowUpDate = pick(merged.FollowUpDate, incoming.FollowUpDate)
	merged.RejectionReason = pick(merged.RejectionReason, incoming.RejectionReason)
	merged.RoundNotes = pick(merged.RoundNotes, incoming.RoundNotes)
	merged.UploadedFilesPath = pick(merged.UploadedFilesPath, incoming.UploadedFilesPath)

	statusChanged := false
	oldStatus := existing.Status
	if incoming.Status != "" && incoming.Status != existing.Status {
		// Avoid accidentally resetting a progressed drive back to Discovered
		// when an AI follow-up payload omits/defaults status.
		if existing.Status == models.StatusDiscovered || incoming.Status != models.StatusDiscovered || incoming.ID > 0 {
			merged.Status = incoming.Status
			statusChanged = true
		}
	}

	now := time.Now()
	merged.UpdatedAt = now

	reportsDir := filepath.Join(r.baseDir, "reports")
	if reportPath, err := WriteReportFile(&merged, reportsDir); err == nil {
		merged.ReportPath = reportPath
	}

	_, err = r.db.Exec(`UPDATE placements SET
		company_name=?, role=?, job_type=?, tier=?, location=?,
		ctc=?, ctc_numeric=?, stipend=?, eligibility_verdict=?, eligibility_reasons=?,
		min_cgpa=?, allowed_branches=?, graduation_year=?, match_score=?,
		matching_skills=?, missing_skills=?, prep_insights=?, selection_rounds=?,
		deadline=?, oa_date=?, interview_date=?, apply_url=?, raw_message=?,
		status=?, notes=?, source=?, contact_person=?, contact_email=?,
		follow_up_date=?, rejection_reason=?, round_notes=?, report_path=?, uploaded_files_path=?, updated_at=?
		WHERE id=?`,
		merged.CompanyName, merged.Role, merged.JobType, merged.Tier, merged.Location,
		merged.CTC, merged.CTCNumeric, merged.Stipend, string(merged.EligibilityVerdict), StringSliceToJSON(merged.EligibilityReasons),
		merged.MinCGPA, StringSliceToJSON(merged.AllowedBranches), merged.GraduationYear, merged.MatchScore,
		StringSliceToJSON(merged.MatchingSkills), StringSliceToJSON(merged.MissingSkills),
		StringSliceToJSON(merged.PrepInsights), StringSliceToJSON(merged.SelectionRounds),
		merged.Deadline, merged.OADate, merged.InterviewDate, merged.ApplyURL, merged.RawMessage,
		string(merged.Status), merged.Notes, merged.Source, merged.ContactPerson, merged.ContactEmail,
		merged.FollowUpDate, merged.RejectionReason, merged.RoundNotes, merged.ReportPath, merged.UploadedFilesPath, now, id)
	if err != nil {
		return nil, fmt.Errorf("failed to update placement: %w", err)
	}

	if source == "" {
		source = "agent"
	}
	if statusChanged {
		_, _ = r.db.Exec("INSERT INTO status_history (placement_id, from_status, to_status, changed_at, source, note) VALUES (?, ?, ?, ?, ?, ?)",
			id, string(oldStatus), string(merged.Status), now, source, "Drive updated")
		tsvPath := filepath.Join(r.baseDir, "data", "status-log.tsv")
		_ = AppendStatusLog(tsvPath, models.StatusLogEntry{
			ID:          id,
			PlacementID: id,
			FromStatus:  string(oldStatus),
			ToStatus:    string(merged.Status),
			ChangedAt:   now,
			Source:      source,
			Note:        "Drive updated",
		})
	}

	if err := r.SyncAllToMarkdown(); err != nil {
		return nil, err
	}
	return r.GetPlacement(id)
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
	_, err := r.MergeUpdatePlacement(id, p, "web")
	return err
}
