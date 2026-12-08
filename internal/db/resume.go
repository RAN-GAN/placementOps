package db

import (
	"database/sql"
	"fmt"
	"regexp"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

const resumeSelectCols = `
	r.id, r.placement_id, COALESCE(p.company_name, ''), COALESCE(p.role, ''),
	r.name, r.slug, r.is_master, r.template_id, r.source_path, r.pdf_path,
	r.page_count, r.compile_status, r.compile_log, r.tailor_notes,
	r.last_compiled_at, r.created_at, r.updated_at
`

const resumeFromJoin = `
	FROM resumes r
	LEFT JOIN placements p ON p.id = r.placement_id
`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanResume(s rowScanner) (*models.Resume, error) {
	var res models.Resume
	var placementID sql.NullInt64
	var isMasterInt int
	var lastCompiled sql.NullTime

	err := s.Scan(
		&res.ID, &placementID, &res.CompanyName, &res.Role,
		&res.Name, &res.Slug, &isMasterInt, &res.TemplateID, &res.SourcePath, &res.PDFPath,
		&res.PageCount, &res.CompileStatus, &res.CompileLog, &res.TailorNotes,
		&lastCompiled, &res.CreatedAt, &res.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if placementID.Valid {
		v := placementID.Int64
		res.PlacementID = &v
	}
	res.IsMaster = isMasterInt != 0
	if lastCompiled.Valid {
		t := lastCompiled.Time
		res.LastCompiledAt = &t
	}
	return &res, nil
}

func (r *Repository) ListResumes(placementID *int64) ([]models.Resume, error) {
	query := "SELECT " + resumeSelectCols + resumeFromJoin
	var args []any
	if placementID != nil {
		query += " WHERE r.placement_id = ?"
		args = append(args, *placementID)
	}
	query += " ORDER BY r.updated_at DESC, r.id DESC"

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to list resumes: %w", err)
	}
	defer rows.Close()

	out := make([]models.Resume, 0)
	for rows.Next() {
		item, err := scanResume(rows)
		if err != nil {
			return nil, fmt.Errorf("failed to scan resume: %w", err)
		}
		out = append(out, *item)
	}
	return out, rows.Err()
}

func (r *Repository) GetLatestResume() (*models.Resume, error) {
	row := r.db.QueryRow("SELECT " + resumeSelectCols + resumeFromJoin + " ORDER BY r.updated_at DESC, r.id DESC LIMIT 1")
	res, err := scanResume(row)
	if err != nil {
		return nil, err
	}
	return res, nil
}

func (r *Repository) GetMasterResume() (*models.Resume, error) {
	row := r.db.QueryRow("SELECT " + resumeSelectCols + resumeFromJoin + " WHERE r.is_master = 1 ORDER BY r.updated_at DESC, r.id DESC LIMIT 1")
	res, err := scanResume(row)
	if err != nil {
		return nil, err
	}
	return res, nil
}

func (r *Repository) GetResume(id int64) (*models.Resume, error) {
	row := r.db.QueryRow("SELECT "+resumeSelectCols+resumeFromJoin+" WHERE r.id = ?", id)
	res, err := scanResume(row)
	if err != nil {
		return nil, err
	}
	return res, nil
}

func (r *Repository) GetResumeByPlacement(placementID int64) (*models.Resume, error) {
	row := r.db.QueryRow("SELECT "+resumeSelectCols+resumeFromJoin+" WHERE r.placement_id = ? ORDER BY r.updated_at DESC, r.id DESC LIMIT 1", placementID)
	res, err := scanResume(row)
	if err != nil {
		return nil, err
	}
	return res, nil
}

var nonSlugChars = regexp.MustCompile(`[^a-z0-9]+`)

// SanitizeResumeSlug turns an arbitrary label into a URL/filesystem-safe slug.
func SanitizeResumeSlug(input string) string {
	s := strings.ToLower(strings.TrimSpace(input))
	s = nonSlugChars.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if s == "" {
		s = "resume"
	}
	if len(s) > 64 {
		s = strings.TrimRight(s[:64], "-")
	}
	return s
}

func (r *Repository) ensureUniqueSlug(tx *sql.Tx, base string) (string, error) {
	slug := SanitizeResumeSlug(base)
	cand := slug
	for i := 2; ; i++ {
		var count int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM resumes WHERE slug = ?`, cand).Scan(&count); err != nil {
			return "", err
		}
		if count == 0 {
			return cand, nil
		}
		cand = fmt.Sprintf("%s-%d", slug, i)
	}
}

func (r *Repository) CreateResume(res *models.Resume) (*models.Resume, error) {
	if strings.TrimSpace(res.Name) == "" {
		res.Name = "Untitled Resume"
	}
	if strings.TrimSpace(res.TemplateID) == "" {
		res.TemplateID = "ats-classic"
	}
	if strings.TrimSpace(res.CompileStatus) == "" {
		res.CompileStatus = "idle"
	}

	tx, err := r.db.Begin()
	if err != nil {
		return nil, fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	slugBase := res.Slug
	if strings.TrimSpace(slugBase) == "" {
		slugBase = res.Name
	}
	uniqueSlug, err := r.ensureUniqueSlug(tx, slugBase)
	if err != nil {
		return nil, fmt.Errorf("failed to allocate resume slug: %w", err)
	}
	res.Slug = uniqueSlug

	if strings.TrimSpace(res.SourcePath) == "" {
		res.SourcePath = fmt.Sprintf("resumes/%s/main.typ", uniqueSlug)
	}

	if res.IsMaster {
		if _, err := tx.Exec(`UPDATE resumes SET is_master = 0 WHERE is_master != 0`); err != nil {
			return nil, fmt.Errorf("failed to clear previous master resume: %w", err)
		}
	}

	var placementArg any
	if res.PlacementID != nil && *res.PlacementID > 0 {
		placementArg = *res.PlacementID
	}
	isMasterInt := 0
	if res.IsMaster {
		isMasterInt = 1
	}

	now := time.Now().UTC()
	execRes, err := tx.Exec(`
		INSERT INTO resumes (
			placement_id, name, slug, is_master, template_id, source_path, pdf_path,
			page_count, compile_status, compile_log, tailor_notes, last_compiled_at,
			created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		placementArg, res.Name, res.Slug, isMasterInt, res.TemplateID, res.SourcePath, res.PDFPath,
		res.PageCount, res.CompileStatus, res.CompileLog, res.TailorNotes, res.LastCompiledAt,
		now, now,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to create resume: %w", err)
	}

	id, err := execRes.LastInsertId()
	if err != nil {
		return nil, fmt.Errorf("failed to read resume id: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("failed to commit resume creation: %w", err)
	}

	return r.GetResume(id)
}

func (r *Repository) UpdateResume(res *models.Resume) (*models.Resume, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if res.IsMaster {
		if _, err := tx.Exec(`UPDATE resumes SET is_master = 0 WHERE id != ? AND is_master != 0`, res.ID); err != nil {
			return nil, fmt.Errorf("failed to clear previous master resume: %w", err)
		}
	}

	isMasterInt := 0
	if res.IsMaster {
		isMasterInt = 1
	}

	var placementArg any
	if res.PlacementID != nil && *res.PlacementID > 0 {
		placementArg = *res.PlacementID
	}

	now := time.Now().UTC()
	_, err = tx.Exec(`
		UPDATE resumes SET
			placement_id = ?,
			name = ?,
			is_master = ?,
			template_id = ?,
			compile_status = ?,
			compile_log = ?,
			page_count = ?,
			tailor_notes = ?,
			updated_at = ?
		WHERE id = ?`,
		placementArg, res.Name, isMasterInt, res.TemplateID,
		res.CompileStatus, res.CompileLog, res.PageCount, res.TailorNotes,
		now, res.ID,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to update resume: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("failed to commit resume update: %w", err)
	}

	return r.GetResume(res.ID)
}

func (r *Repository) UpdateResumePDFMeta(id int64, pdfPath string, pageCount int, compileStatus, compileLog string) (*models.Resume, error) {
	now := time.Now().UTC()
	if strings.TrimSpace(compileStatus) == "" {
		compileStatus = "success"
	}
	_, err := r.db.Exec(`
		UPDATE resumes SET
			pdf_path = ?,
			page_count = ?,
			compile_status = ?,
			compile_log = ?,
			last_compiled_at = ?,
			updated_at = ?
		WHERE id = ?`,
		pdfPath, pageCount, compileStatus, compileLog, now, now, id,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to update resume PDF metadata: %w", err)
	}
	return r.GetResume(id)
}

func (r *Repository) SetMasterResume(id int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`UPDATE resumes SET is_master = 0 WHERE is_master != 0`); err != nil {
		return fmt.Errorf("failed to reset master resume flags: %w", err)
	}
	res, err := tx.Exec(`UPDATE resumes SET is_master = 1, updated_at = ? WHERE id = ?`, time.Now().UTC(), id)
	if err != nil {
		return fmt.Errorf("failed to set master resume: %w", err)
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return sql.ErrNoRows
	}
	return tx.Commit()
}

func (r *Repository) DeleteResume(id int64) error {
	res, err := r.db.Exec(`DELETE FROM resumes WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("failed to delete resume: %w", err)
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *Repository) ListResumeAssistantMessages(resumeID int64) ([]models.ResumeAssistantMessage, error) {
	rows, err := r.db.Query(`
		SELECT id, resume_id, role, content, proposed_source, applied, created_at
		FROM resume_assistant_messages
		WHERE resume_id = ?
		ORDER BY id ASC`, resumeID)
	if err != nil {
		return nil, fmt.Errorf("failed to list resume assistant messages: %w", err)
	}
	defer rows.Close()

	out := make([]models.ResumeAssistantMessage, 0)
	for rows.Next() {
		var m models.ResumeAssistantMessage
		var appliedInt int
		if err := rows.Scan(&m.ID, &m.ResumeID, &m.Role, &m.Content, &m.ProposedSource, &appliedInt, &m.CreatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan resume assistant message: %w", err)
		}
		m.Applied = appliedInt != 0
		out = append(out, m)
	}
	return out, rows.Err()
}

func (r *Repository) AddResumeAssistantMessage(msg *models.ResumeAssistantMessage) (*models.ResumeAssistantMessage, error) {
	if msg.ResumeID <= 0 {
		return nil, fmt.Errorf("resume_id is required")
	}
	if strings.TrimSpace(msg.Role) == "" {
		return nil, fmt.Errorf("role is required")
	}
	appliedInt := 0
	if msg.Applied {
		appliedInt = 1
	}
	now := time.Now().UTC()
	res, err := r.db.Exec(`
		INSERT INTO resume_assistant_messages (resume_id, role, content, proposed_source, applied, created_at)
		VALUES (?, ?, ?, ?, ?, ?)`,
		msg.ResumeID, msg.Role, msg.Content, msg.ProposedSource, appliedInt, now,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to add resume assistant message: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, fmt.Errorf("failed to read assistant message id: %w", err)
	}
	msg.ID = id
	msg.CreatedAt = now
	return msg, nil
}

func (r *Repository) MarkResumeAssistantApplied(msgID int64) error {
	res, err := r.db.Exec(`UPDATE resume_assistant_messages SET applied = 1 WHERE id = ?`, msgID)
	if err != nil {
		return fmt.Errorf("failed to mark message applied: %w", err)
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}
