package db

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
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
	p.ReportPath = r.relativeReportPath(reportPath)

	if p.Source == "" {
		p.Source = source
	}
	p.NeedsReverify = false
	maxBacklogs := -1
	if p.MaxActiveBacklogs != nil {
		maxBacklogs = *p.MaxActiveBacklogs
	}
	archivedInt := 0
	if p.Archived {
		archivedInt = 1
	}

	// 2. Insert into SQLite placements table
	query := `
	INSERT INTO placements (
		report_number, company_name, role, job_type, tier, location,
		ctc, ctc_numeric, stipend, eligibility_verdict, eligibility_reasons,
		min_cgpa, min_tenth_percentage, min_twelfth_percentage, max_active_backlogs, allowed_degrees,
		allowed_branches, graduation_year, match_score,
		matching_skills, missing_skills, prep_insights, selection_rounds,
		deadline, oa_date, interview_date, apply_url, raw_message,
		status, notes, source, contact_person, contact_email, follow_up_date, rejection_reason, round_notes,
		needs_reverify, archived, report_path, uploaded_files_path, created_at, updated_at
	) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`
	res, err := r.db.Exec(query,
		p.ReportNumber, p.CompanyName, p.Role, p.JobType, p.Tier, p.Location,
		p.CTC, p.CTCNumeric, p.Stipend, string(p.EligibilityVerdict), StringSliceToJSON(p.EligibilityReasons),
		p.MinCGPA, p.MinTenthPercentage, p.MinTwelfthPercentage, maxBacklogs, StringSliceToJSON(p.AllowedDegrees),
		StringSliceToJSON(p.AllowedBranches), p.GraduationYear, p.MatchScore,
		StringSliceToJSON(p.MatchingSkills), StringSliceToJSON(p.MissingSkills),
		StringSliceToJSON(p.PrepInsights), StringSliceToJSON(p.SelectionRounds),
		p.Deadline, p.OADate, p.InterviewDate, p.ApplyURL, p.RawMessage,
		string(p.Status), p.Notes, p.Source, p.ContactPerson, p.ContactEmail, p.FollowUpDate, p.RejectionReason, p.RoundNotes,
		0, archivedInt, p.ReportPath, p.UploadedFilesPath, p.CreatedAt, p.UpdatedAt,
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

type placementRowScanner interface {
	Scan(dest ...any) error
}

const placementSelectCols = `id, report_number, company_name, role, job_type, tier, location,
		ctc, ctc_numeric, stipend, eligibility_verdict, eligibility_reasons,
		min_cgpa, min_tenth_percentage, min_twelfth_percentage, max_active_backlogs, allowed_degrees,
		allowed_branches, graduation_year, match_score,
		matching_skills, missing_skills, prep_insights, selection_rounds,
		deadline, oa_date, interview_date, apply_url, raw_message,
		status, notes, source, contact_person, contact_email, follow_up_date, rejection_reason, round_notes,
		needs_reverify, archived, report_path, uploaded_files_path, created_at, updated_at`

func scanPlacement(s placementRowScanner) (*models.Placement, error) {
	var p models.Placement
	var eligReasons, allowedDegrees, allowedBranches, matchingSkills, missingSkills, prepInsights, selectionRounds string
	var verdict, status string
	var maxBacklogs, needsReverify, archivedInt int

	err := s.Scan(
		&p.ID, &p.ReportNumber, &p.CompanyName, &p.Role, &p.JobType, &p.Tier, &p.Location,
		&p.CTC, &p.CTCNumeric, &p.Stipend, &verdict, &eligReasons,
		&p.MinCGPA, &p.MinTenthPercentage, &p.MinTwelfthPercentage, &maxBacklogs, &allowedDegrees,
		&allowedBranches, &p.GraduationYear, &p.MatchScore,
		&matchingSkills, &missingSkills, &prepInsights, &selectionRounds,
		&p.Deadline, &p.OADate, &p.InterviewDate, &p.ApplyURL, &p.RawMessage,
		&status, &p.Notes, &p.Source, &p.ContactPerson, &p.ContactEmail, &p.FollowUpDate, &p.RejectionReason, &p.RoundNotes,
		&needsReverify, &archivedInt, &p.ReportPath, &p.UploadedFilesPath, &p.CreatedAt, &p.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}

	p.EligibilityVerdict = models.EligibilityVerdict(verdict)
	p.Status = models.PlacementStatus(status)
	p.EligibilityReasons = JSONToStringSlice(eligReasons)
	p.AllowedDegrees = JSONToStringSlice(allowedDegrees)
	p.AllowedBranches = JSONToStringSlice(allowedBranches)
	p.MatchingSkills = JSONToStringSlice(matchingSkills)
	p.MissingSkills = JSONToStringSlice(missingSkills)
	p.PrepInsights = JSONToStringSlice(prepInsights)
	p.SelectionRounds = JSONToStringSlice(selectionRounds)
	if maxBacklogs >= 0 {
		v := maxBacklogs
		p.MaxActiveBacklogs = &v
	}
	p.NeedsReverify = needsReverify != 0
	p.Archived = archivedInt != 0

	return &p, nil
}

func (r *Repository) GetPlacement(id int64) (*models.Placement, error) {
	row := r.db.QueryRow("SELECT "+placementSelectCols+" FROM placements WHERE id = ?", id)
	return scanPlacement(row)
}

func (r *Repository) GetPlacementByReportNumber(reportNumber int) (*models.Placement, error) {
	row := r.db.QueryRow("SELECT "+placementSelectCols+" FROM placements WHERE report_number = ? ORDER BY id DESC LIMIT 1", reportNumber)
	return scanPlacement(row)
}

func (r *Repository) ListPlacements(statusFilter string, search string) ([]models.Placement, error) {
	query := "SELECT " + placementSelectCols + " FROM placements WHERE 1=1"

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
		p, err := scanPlacement(rows)
		if err != nil {
			return nil, err
		}
		placements = append(placements, *p)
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
	archived := p.Archived
	if newStatus != models.StatusRejected {
		archived = false
	}
	archivedInt := 0
	if archived {
		archivedInt = 1
	}
	_, err = r.db.Exec("UPDATE placements SET status = ?, archived = ?, updated_at = ? WHERE id = ?", string(newStatus), archivedInt, now, id)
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
		TotalDrives:   len(placements),
		TopSkills:     []models.SkillFrequency{},
		MatchedSkills: []models.SkillFrequency{},
		MissingSkills: []models.SkillFrequency{},
		FunnelStages:  []models.FunnelStageMetric{},
	}

	type skillAgg struct {
		label string
		count int
	}
	addSkills := func(target map[string]*skillAgg, items []string) {
		seen := map[string]bool{}
		for _, raw := range items {
			trimmed := strings.TrimSpace(raw)
			if trimmed == "" {
				continue
			}
			key := strings.ToLower(trimmed)
			if seen[key] {
				continue
			}
			seen[key] = true
			if target[key] == nil {
				target[key] = &skillAgg{label: trimmed}
			}
			target[key].count++
		}
	}

	allSkillMap := make(map[string]*skillAgg)
	matchedSkillMap := make(map[string]*skillAgg)
	missingSkillMap := make(map[string]*skillAgg)
	var totalCTC float64
	var ctcCount int

	stageOrder := map[models.PlacementStatus]int{
		models.StatusDiscovered: 0,
		models.StatusApplied:    1,
		models.StatusOA:         2,
		models.StatusInterview:  3,
		models.StatusOffer:      4,
	}
	funnelStatuses := []models.PlacementStatus{
		models.StatusDiscovered,
		models.StatusApplied,
		models.StatusOA,
		models.StatusInterview,
		models.StatusOffer,
	}

	// Track per-placement highest stage reached and stage transitions from status_history.
	reachedByPlacement := make(map[int64]map[models.PlacementStatus]bool, len(placements))
	for _, p := range placements {
		reached := map[models.PlacementStatus]bool{models.StatusDiscovered: true}
		if ord, ok := stageOrder[p.Status]; ok {
			for st, sOrd := range stageOrder {
				if sOrd <= ord {
					reached[st] = true
				}
			}
		}
		reachedByPlacement[p.ID] = reached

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

		addSkills(matchedSkillMap, p.MatchingSkills)
		addSkills(missingSkillMap, p.MissingSkills)
		addSkills(allSkillMap, append(append([]string{}, p.MatchingSkills...), p.MissingSkills...))
	}

	type historyEvent struct {
		placementID int64
		toStatus    models.PlacementStatus
		changedAt   time.Time
	}
	eventsByPlacement := make(map[int64][]historyEvent)
	if hRows, hErr := r.db.Query(`SELECT placement_id, to_status, changed_at FROM status_history ORDER BY placement_id ASC, changed_at ASC, id ASC`); hErr == nil {
		defer hRows.Close()
		for hRows.Next() {
			var pid int64
			var toSt string
			var changedAt time.Time
			if scanErr := hRows.Scan(&pid, &toSt, &changedAt); scanErr != nil {
				continue
			}
			st := models.PlacementStatus(toSt)
			if reached, exists := reachedByPlacement[pid]; exists {
				if ord, ok := stageOrder[st]; ok {
					for stage, sOrd := range stageOrder {
						if sOrd <= ord {
							reached[stage] = true
						}
					}
				}
			}
			eventsByPlacement[pid] = append(eventsByPlacement[pid], historyEvent{
				placementID: pid,
				toStatus:    st,
				changedAt:   changedAt,
			})
		}
	}

	stageDurationsDays := make(map[models.PlacementStatus][]float64)
	for _, evs := range eventsByPlacement {
		for i := 0; i+1 < len(evs); i++ {
			cur := evs[i]
			next := evs[i+1]
			if _, ok := stageOrder[cur.toStatus]; !ok {
				continue
			}
			days := next.changedAt.Sub(cur.changedAt).Hours() / 24.0
			if days < 0 {
				days = 0
			}
			stageDurationsDays[cur.toStatus] = append(stageDurationsDays[cur.toStatus], days)
		}
	}

	medianOf := func(vals []float64) *float64 {
		if len(vals) == 0 {
			return nil
		}
		cp := append([]float64(nil), vals...)
		sort.Float64s(cp)
		mid := len(cp) / 2
		var med float64
		if len(cp)%2 == 1 {
			med = cp[mid]
		} else {
			med = (cp[mid-1] + cp[mid]) / 2.0
		}
		rounded := math.Round(med*10) / 10
		return &rounded
	}

	prevCount := len(placements)
	for idx, stage := range funnelStatuses {
		count := 0
		for _, reached := range reachedByPlacement {
			if reached[stage] {
				count++
			}
		}
		convTotal := 0.0
		if len(placements) > 0 {
			convTotal = math.Round((float64(count)/float64(len(placements)))*1000) / 10
		}
		stepConv := 100.0
		if idx > 0 {
			if prevCount > 0 {
				stepConv = math.Round((float64(count)/float64(prevCount))*1000) / 10
			} else {
				stepConv = 0
			}
		}
		if len(placements) == 0 {
			stepConv = 0
		}
		m.FunnelStages = append(m.FunnelStages, models.FunnelStageMetric{
			Stage:             string(stage),
			ReachedCount:      count,
			ConversionPct:     convTotal,
			StepConversionPct: stepConv,
			MedianDays:        medianOf(stageDurationsDays[stage]),
		})
		prevCount = count
	}

	if ctcCount > 0 {
		m.AvgCTC = totalCTC / float64(ctcCount)
	}

	toSortedSlice := func(src map[string]*skillAgg) []models.SkillFrequency {
		out := make([]models.SkillFrequency, 0, len(src))
		for _, agg := range src {
			out = append(out, models.SkillFrequency{Skill: agg.label, Count: agg.count})
		}
		sort.Slice(out, func(i, j int) bool {
			if out[i].Count != out[j].Count {
				return out[i].Count > out[j].Count
			}
			return strings.ToLower(out[i].Skill) < strings.ToLower(out[j].Skill)
		})
		return out
	}

	m.TopSkills = toSortedSlice(allSkillMap)
	m.MatchedSkills = toSortedSlice(matchedSkillMap)
	m.MissingSkills = toSortedSlice(missingSkillMap)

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
	if incoming.MinTenthPercentage > 0 {
		merged.MinTenthPercentage = incoming.MinTenthPercentage
	}
	if incoming.MinTwelfthPercentage > 0 {
		merged.MinTwelfthPercentage = incoming.MinTwelfthPercentage
	}
	if incoming.MaxActiveBacklogs != nil {
		merged.MaxActiveBacklogs = incoming.MaxActiveBacklogs
	}
	if len(incoming.AllowedDegrees) > 0 {
		merged.AllowedDegrees = incoming.AllowedDegrees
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
	merged.NeedsReverify = false

	oldStatus := existing.Status
	if incoming.Status != "" && incoming.Status != existing.Status {
		// Avoid accidentally resetting a progressed drive back to Discovered
		// when an AI follow-up payload omits/defaults status.
		if existing.Status == models.StatusDiscovered || incoming.Status != models.StatusDiscovered || incoming.ID > 0 {
			merged.Status = incoming.Status
		}
	}

	return r.SaveUpdatedPlacement(id, &merged, oldStatus, source)
}

// SaveUpdatedPlacement writes a complete placement record update, records any
// status transition in status_history/status-log.tsv, and refreshes markdown files.
func (r *Repository) SaveUpdatedPlacement(id int64, p *models.Placement, oldStatus models.PlacementStatus, source string) (*models.Placement, error) {
	now := time.Now()
	p.UpdatedAt = now

	reportsDir := filepath.Join(r.baseDir, "reports")
	if reportPath, err := WriteReportFile(p, reportsDir); err == nil {
		p.ReportPath = r.relativeReportPath(reportPath)
	}

	maxBacklogs := -1
	if p.MaxActiveBacklogs != nil {
		maxBacklogs = *p.MaxActiveBacklogs
	}
	needsReverifyInt := 0
	if p.NeedsReverify {
		needsReverifyInt = 1
	}
	archivedInt := 0
	if p.Archived {
		archivedInt = 1
	}

	_, err := r.db.Exec(`UPDATE placements SET
		company_name=?, role=?, job_type=?, tier=?, location=?,
		ctc=?, ctc_numeric=?, stipend=?, eligibility_verdict=?, eligibility_reasons=?,
		min_cgpa=?, min_tenth_percentage=?, min_twelfth_percentage=?, max_active_backlogs=?, allowed_degrees=?,
		allowed_branches=?, graduation_year=?, match_score=?,
		matching_skills=?, missing_skills=?, prep_insights=?, selection_rounds=?,
		deadline=?, oa_date=?, interview_date=?, apply_url=?, raw_message=?,
		status=?, notes=?, source=?, contact_person=?, contact_email=?,
		follow_up_date=?, rejection_reason=?, round_notes=?, needs_reverify=?, archived=?, report_path=?, uploaded_files_path=?, updated_at=?
		WHERE id=?`,
		p.CompanyName, p.Role, p.JobType, p.Tier, p.Location,
		p.CTC, p.CTCNumeric, p.Stipend, string(p.EligibilityVerdict), StringSliceToJSON(p.EligibilityReasons),
		p.MinCGPA, p.MinTenthPercentage, p.MinTwelfthPercentage, maxBacklogs, StringSliceToJSON(p.AllowedDegrees),
		StringSliceToJSON(p.AllowedBranches), p.GraduationYear, p.MatchScore,
		StringSliceToJSON(p.MatchingSkills), StringSliceToJSON(p.MissingSkills),
		StringSliceToJSON(p.PrepInsights), StringSliceToJSON(p.SelectionRounds),
		p.Deadline, p.OADate, p.InterviewDate, p.ApplyURL, p.RawMessage,
		string(p.Status), p.Notes, p.Source, p.ContactPerson, p.ContactEmail,
		p.FollowUpDate, p.RejectionReason, p.RoundNotes, needsReverifyInt, archivedInt, p.ReportPath, p.UploadedFilesPath, now, id)
	if err != nil {
		return nil, fmt.Errorf("failed to update placement: %w", err)
	}

	if source == "" {
		source = "agent"
	}
	if p.Status != "" && oldStatus != "" && p.Status != oldStatus {
		_, _ = r.db.Exec("INSERT INTO status_history (placement_id, from_status, to_status, changed_at, source, note) VALUES (?, ?, ?, ?, ?, ?)",
			id, string(oldStatus), string(p.Status), now, source, "Drive updated")
		tsvPath := filepath.Join(r.baseDir, "data", "status-log.tsv")
		_ = AppendStatusLog(tsvPath, models.StatusLogEntry{
			ID:          id,
			PlacementID: id,
			FromStatus:  string(oldStatus),
			ToStatus:    string(p.Status),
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

// SetArchived updates the archived flag of a placement and returns the updated record.
func (r *Repository) SetArchived(id int64, archived bool) (*models.Placement, error) {
	if _, err := r.GetPlacement(id); err != nil {
		return nil, fmt.Errorf("placement not found: %w", err)
	}
	archivedInt := 0
	if archived {
		archivedInt = 1
	}
	now := time.Now()
	if _, err := r.db.Exec("UPDATE placements SET archived = ?, updated_at = ? WHERE id = ?", archivedInt, now, id); err != nil {
		return nil, fmt.Errorf("failed to update archive status: %w", err)
	}
	return r.GetPlacement(id)
}

// MarkAllPlacementsNeedsReverify flags every tracked placement for eligibility
// re-verification after candidate academic credentials change.
func (r *Repository) MarkAllPlacementsNeedsReverify() error {
	_, err := r.db.Exec(`UPDATE placements SET needs_reverify = 1`)
	return err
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

func (r *Repository) relativeReportPath(writtenPath string) string {
	if writtenPath == "" {
		return ""
	}
	if rel, err := filepath.Rel(r.baseDir, writtenPath); err == nil && !strings.HasPrefix(rel, "..") && !filepath.IsAbs(rel) {
		return filepath.ToSlash(rel)
	}
	return filepath.ToSlash(filepath.Join("reports", reportBaseName(writtenPath)))
}

func (r *Repository) UpdatePlacementDetails(id int64, p *models.Placement) error {
	_, err := r.MergeUpdatePlacement(id, p, "web")
	return err
}
