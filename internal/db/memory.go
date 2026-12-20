package db

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode"

	"placement-tracker/internal/models"
)

const memoryCols = `
	id, category, subject, normalized_subject, summary,
	details_json, follow_ups_json, weak_spots_json,
	source_type, source_id, pinned, archived,
	last_discussed_at, created_at, updated_at
`

func newMemoryID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("mem-%d", time.Now().UnixNano())
	}
	return "mem-" + hex.EncodeToString(buf)
}

// NormalizeMemorySubject produces a canonical key for deduplicating project/topic memories.
func NormalizeMemorySubject(subject string) string {
	var b strings.Builder
	lastSpace := false
	for _, r := range strings.ToLower(strings.TrimSpace(subject)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
			lastSpace = false
		} else if !lastSpace && b.Len() > 0 {
			b.WriteByte(' ')
			lastSpace = true
		}
	}
	return strings.TrimSpace(b.String())
}

func scanMemory(s rowScanner) (*models.CandidateMemory, error) {
	var m models.CandidateMemory
	var category, detailsJSON, followUpsJSON, weakSpotsJSON string
	var pinnedInt, archivedInt int
	var lastDiscussed sql.NullTime

	err := s.Scan(
		&m.ID, &category, &m.Subject, &m.NormalizedSubject, &m.Summary,
		&detailsJSON, &followUpsJSON, &weakSpotsJSON,
		&m.SourceType, &m.SourceID, &pinnedInt, &archivedInt,
		&lastDiscussed, &m.CreatedAt, &m.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	m.Category = normalizeMemoryCategory(models.MemoryCategory(category))
	m.Pinned = pinnedInt != 0
	m.Archived = archivedInt != 0
	if lastDiscussed.Valid {
		t := lastDiscussed.Time
		m.LastDiscussedAt = &t
	}
	if strings.TrimSpace(detailsJSON) != "" && strings.TrimSpace(detailsJSON) != "{}" {
		_ = json.Unmarshal([]byte(detailsJSON), &m.Details)
	}
	if strings.TrimSpace(followUpsJSON) != "" {
		_ = json.Unmarshal([]byte(followUpsJSON), &m.FollowUps)
	}
	if m.FollowUps == nil {
		m.FollowUps = []string{}
	}
	if strings.TrimSpace(weakSpotsJSON) != "" {
		_ = json.Unmarshal([]byte(weakSpotsJSON), &m.WeakSpots)
	}
	if m.WeakSpots == nil {
		m.WeakSpots = []string{}
	}
	return &m, nil
}

func normalizeMemoryCategory(cat models.MemoryCategory) models.MemoryCategory {
	switch models.MemoryCategory(strings.ToLower(strings.TrimSpace(string(cat)))) {
	case models.MemoryProject:
		return models.MemoryProject
	case models.MemoryExperience:
		return models.MemoryExperience
	case models.MemoryStory:
		return models.MemoryStory
	case models.MemoryTechnicalClaim:
		return models.MemoryTechnicalClaim
	case models.MemoryWeaknessGap:
		return models.MemoryWeaknessGap
	case models.MemoryFact:
		return models.MemoryFact
	default:
		return models.MemoryProject
	}
}

func cleanStringSlice(items []string) []string {
	if len(items) == 0 {
		return []string{}
	}
	seen := make(map[string]bool, len(items))
	out := make([]string, 0, len(items))
	for _, raw := range items {
		t := strings.TrimSpace(raw)
		if t == "" {
			continue
		}
		key := strings.ToLower(t)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, t)
	}
	return out
}

func mergeUniqueStrings(existing, incoming []string, maxLen int) []string {
	merged := cleanStringSlice(append(append([]string{}, existing...), incoming...))
	if maxLen > 0 && len(merged) > maxLen {
		return merged[len(merged)-maxLen:]
	}
	return merged
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// CreateMemory inserts a new candidate memory record.
func (r *Repository) CreateMemory(m *models.CandidateMemory) error {
	if m == nil {
		return fmt.Errorf("memory record is required")
	}
	if strings.TrimSpace(m.ID) == "" {
		m.ID = newMemoryID()
	}
	m.Category = normalizeMemoryCategory(m.Category)
	m.Subject = strings.TrimSpace(m.Subject)
	m.Summary = strings.TrimSpace(m.Summary)
	if m.Subject == "" && m.Summary == "" {
		return fmt.Errorf("memory subject or summary is required")
	}
	if m.Subject == "" {
		m.Subject = m.Summary
		if len(m.Subject) > 72 {
			m.Subject = strings.TrimSpace(m.Subject[:72])
		}
	}
	m.NormalizedSubject = NormalizeMemorySubject(m.Subject)
	if strings.TrimSpace(m.SourceType) == "" {
		m.SourceType = "manual"
	}

	m.Details.TechStack = cleanStringSlice(m.Details.TechStack)
	m.Details.Metrics = cleanStringSlice(m.Details.Metrics)
	m.Details.TradeOffs = cleanStringSlice(m.Details.TradeOffs)
	m.Details.BugsOrChallenges = cleanStringSlice(m.Details.BugsOrChallenges)
	m.Details.Architecture = strings.TrimSpace(m.Details.Architecture)
	m.Details.UserOwnership = strings.TrimSpace(m.Details.UserOwnership)
	m.FollowUps = cleanStringSlice(m.FollowUps)
	m.WeakSpots = cleanStringSlice(m.WeakSpots)

	detailsBytes, _ := json.Marshal(m.Details)
	followBytes, _ := json.Marshal(m.FollowUps)
	weakBytes, _ := json.Marshal(m.WeakSpots)

	_, err := r.db.Exec(`
		INSERT INTO candidate_memories (
			id, category, subject, normalized_subject, summary,
			details_json, follow_ups_json, weak_spots_json,
			source_type, source_id, pinned, archived, last_discussed_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		m.ID, string(m.Category), m.Subject, m.NormalizedSubject, m.Summary,
		string(detailsBytes), string(followBytes), string(weakBytes),
		m.SourceType, strings.TrimSpace(m.SourceID), boolToInt(m.Pinned), boolToInt(m.Archived),
		m.LastDiscussedAt,
	)
	if err != nil {
		return fmt.Errorf("failed to create memory: %w", err)
	}
	return nil
}

// UpdateMemory updates an existing candidate memory record by ID.
func (r *Repository) UpdateMemory(m *models.CandidateMemory) error {
	if m == nil || strings.TrimSpace(m.ID) == "" {
		return fmt.Errorf("memory id is required")
	}
	m.Category = normalizeMemoryCategory(m.Category)
	m.Subject = strings.TrimSpace(m.Subject)
	m.Summary = strings.TrimSpace(m.Summary)
	m.NormalizedSubject = NormalizeMemorySubject(m.Subject)
	m.Details.TechStack = cleanStringSlice(m.Details.TechStack)
	m.Details.Metrics = cleanStringSlice(m.Details.Metrics)
	m.Details.TradeOffs = cleanStringSlice(m.Details.TradeOffs)
	m.Details.BugsOrChallenges = cleanStringSlice(m.Details.BugsOrChallenges)
	m.Details.Architecture = strings.TrimSpace(m.Details.Architecture)
	m.Details.UserOwnership = strings.TrimSpace(m.Details.UserOwnership)
	m.FollowUps = cleanStringSlice(m.FollowUps)
	m.WeakSpots = cleanStringSlice(m.WeakSpots)

	detailsBytes, _ := json.Marshal(m.Details)
	followBytes, _ := json.Marshal(m.FollowUps)
	weakBytes, _ := json.Marshal(m.WeakSpots)

	res, err := r.db.Exec(`
		UPDATE candidate_memories
		SET category = ?, subject = ?, normalized_subject = ?, summary = ?,
			details_json = ?, follow_ups_json = ?, weak_spots_json = ?,
			pinned = ?, archived = ?,
			last_discussed_at = COALESCE(?, last_discussed_at),
			updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`,
		string(m.Category), m.Subject, m.NormalizedSubject, m.Summary,
		string(detailsBytes), string(followBytes), string(weakBytes),
		boolToInt(m.Pinned), boolToInt(m.Archived), m.LastDiscussedAt, m.ID,
	)
	if err != nil {
		return fmt.Errorf("failed to update memory: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// GetMemory fetches one candidate memory by ID.
func (r *Repository) GetMemory(id string) (*models.CandidateMemory, error) {
	row := r.db.QueryRow("SELECT "+memoryCols+" FROM candidate_memories WHERE id = ?", id)
	return scanMemory(row)
}

// DeleteMemory deletes a candidate memory by ID.
func (r *Repository) DeleteMemory(id string) error {
	res, err := r.db.Exec("DELETE FROM candidate_memories WHERE id = ?", id)
	if err != nil {
		return fmt.Errorf("failed to delete memory: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ListMemories returns memories filtered by category, search query, pinned, and archived status.
func (r *Repository) ListMemories(category, query string, pinnedOnly, includeArchived bool, limit int) ([]models.CandidateMemory, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	sqlStr := "SELECT " + memoryCols + " FROM candidate_memories WHERE 1=1"
	var args []any

	if !includeArchived {
		sqlStr += " AND archived = 0"
	}
	if cat := strings.TrimSpace(category); cat != "" && cat != "all" {
		sqlStr += " AND category = ?"
		args = append(args, string(normalizeMemoryCategory(models.MemoryCategory(cat))))
	}
	if pinnedOnly {
		sqlStr += " AND pinned = 1"
	}
	if q := strings.TrimSpace(query); q != "" {
		like := "%" + strings.ToLower(q) + "%"
		sqlStr += " AND (LOWER(subject) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(details_json) LIKE ? OR LOWER(follow_ups_json) LIKE ? OR LOWER(weak_spots_json) LIKE ?)"
		args = append(args, like, like, like, like, like)
	}
	sqlStr += " ORDER BY pinned DESC, COALESCE(last_discussed_at, updated_at) DESC, updated_at DESC LIMIT ?"
	args = append(args, limit)

	rows, err := r.db.Query(sqlStr, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to list memories: %w", err)
	}
	defer rows.Close()

	out := make([]models.CandidateMemory, 0)
	for rows.Next() {
		item, scanErr := scanMemory(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("failed to scan memory: %w", scanErr)
		}
		out = append(out, *item)
	}
	return out, rows.Err()
}

// UpsertMemoryBySubject merges incoming project/topic memory into an existing active memory
// when an explicit ID or matching (category, normalized_subject) exists, or creates a new record.
func (r *Repository) UpsertMemoryBySubject(incoming *models.CandidateMemory) (*models.CandidateMemory, bool, error) {
	if incoming == nil {
		return nil, false, fmt.Errorf("memory is required")
	}
	cat := normalizeMemoryCategory(incoming.Category)
	norm := NormalizeMemorySubject(incoming.Subject)

	var existing *models.CandidateMemory
	if strings.TrimSpace(incoming.ID) != "" {
		if m, err := r.GetMemory(incoming.ID); err == nil {
			existing = m
		}
	}
	if existing == nil && norm != "" {
		row := r.db.QueryRow(
			"SELECT "+memoryCols+" FROM candidate_memories WHERE archived = 0 AND category = ? AND normalized_subject = ? ORDER BY updated_at DESC LIMIT 1",
			string(cat), norm,
		)
		if m, err := scanMemory(row); err == nil {
			existing = m
		}
	}

	now := time.Now().UTC()
	if existing == nil {
		if incoming.LastDiscussedAt == nil {
			incoming.LastDiscussedAt = &now
		}
		if err := r.CreateMemory(incoming); err != nil {
			return nil, false, err
		}
		created, err := r.GetMemory(incoming.ID)
		return created, false, err
	}

	// Merge into existing memory record without discarding previously learned specifics.
	existing.Summary = mergeSummaryText(existing.Summary, incoming.Summary)
	if arch := strings.TrimSpace(incoming.Details.Architecture); arch != "" {
		existing.Details.Architecture = mergeSummaryText(existing.Details.Architecture, arch)
	}
	if own := strings.TrimSpace(incoming.Details.UserOwnership); own != "" {
		existing.Details.UserOwnership = mergeSummaryText(existing.Details.UserOwnership, own)
	}
	existing.Details.TechStack = mergeUniqueStrings(existing.Details.TechStack, incoming.Details.TechStack, 20)
	existing.Details.Metrics = mergeUniqueStrings(existing.Details.Metrics, incoming.Details.Metrics, 12)
	existing.Details.TradeOffs = mergeUniqueStrings(existing.Details.TradeOffs, incoming.Details.TradeOffs, 12)
	existing.Details.BugsOrChallenges = mergeUniqueStrings(existing.Details.BugsOrChallenges, incoming.Details.BugsOrChallenges, 12)

	// When an extraction provides refreshed follow_ups/weak_spots, merge keeping recent items bounded.
	if len(incoming.FollowUps) > 0 {
		existing.FollowUps = mergeUniqueStrings(existing.FollowUps, incoming.FollowUps, 8)
	}
	if len(incoming.WeakSpots) > 0 {
		existing.WeakSpots = mergeUniqueStrings(existing.WeakSpots, incoming.WeakSpots, 8)
	}
	if incoming.Pinned {
		existing.Pinned = true
	}
	if incoming.LastDiscussedAt != nil {
		existing.LastDiscussedAt = incoming.LastDiscussedAt
	} else {
		existing.LastDiscussedAt = &now
	}

	if err := r.UpdateMemory(existing); err != nil {
		return nil, false, err
	}
	updated, err := r.GetMemory(existing.ID)
	return updated, true, err
}

func mergeSummaryText(existing, incoming string) string {
	a := strings.TrimSpace(existing)
	b := strings.TrimSpace(incoming)
	if b == "" {
		return a
	}
	if a == "" {
		return b
	}
	lowA := strings.ToLower(a)
	lowB := strings.ToLower(b)
	if strings.Contains(lowA, lowB) {
		return a
	}
	if strings.Contains(lowB, lowA) {
		return b
	}
	combined := a + " " + b
	if len(combined) > 1200 {
		// Keep newest details while preserving prefix context.
		keepPrefix := 450
		if keepPrefix > len(a) {
			keepPrefix = len(a)
		}
		combined = strings.TrimSpace(a[:keepPrefix]) + " … " + b
		if len(combined) > 1200 {
			combined = combined[len(combined)-1200:]
		}
	}
	return combined
}

// GetMemoryStats returns counts of active memories for UI badges and toggles.
func (r *Repository) GetMemoryStats() (models.MemoryStats, error) {
	items, err := r.ListMemories("", "", false, false, 200)
	if err != nil {
		return models.MemoryStats{}, err
	}
	var st models.MemoryStats
	st.Total = len(items)
	for _, m := range items {
		if m.Category == models.MemoryProject {
			st.Projects++
		}
		if m.Pinned {
			st.Pinned++
		}
		st.FollowUps += len(m.FollowUps)
		st.WeakSpots += len(m.WeakSpots)
	}
	return st, nil
}
