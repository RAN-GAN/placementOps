package server

import (
	"archive/zip"
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"placement-tracker/internal/agent"
	"placement-tracker/internal/models"
	"placement-tracker/internal/resume"
	"placement-tracker/internal/telemetry"
)

const resumeImportPreamble = `You are the PlacementOps Resume Architect running inside the local placement-tracker repository.
Your task is to convert the user's existing resume + profile.json + cv.md into a clean, single-page Typst resume using the ats-classic template.

STRICT RULES:
1. All required context (extracted resume text, profile.json, cv.md, and reference template) is ALREADY provided inline below. Do NOT invoke any tools (read_file, view_file, run_command, grep_search, search_web, etc.) unless an attachment could not be extracted inline — respond directly in a single turn.
2. NEVER write or edit any files on disk, NEVER run ./placement record or ./placement update.
3. NEVER invent, guess, or fabricate metrics, roles, dates, skills, links, or achievements. Every fact must come directly from the uploaded resume, profile.json, or cv.md.
4. Preserve all real project links (GitHub, Blog, Portfolio), quantified metrics, achievements, and highlights.
5. Use Typst syntax compatible with Typst 0.11+ / typst.ts WASM using ONLY the built-in "New Computer Modern" font (size 10pt, A4 paper, 0.28in top, 0.25in bottom, 0.30in left/right margins, justified body paragraphs).
6. Escape literal @, #, $, *, _, <, >, [, ] characters inside text (for example you\@example.com, C\#) so the Typst compiles cleanly with zero errors.
7. Match the reference ats-classic layout cleanly: centered bold uppercase name (15.5pt) + contact rows stacked vertically via #stack(dir: ttb, spacing: 4pt, ...), small #sym.diamond.stroked separators with no stray spaces, ruled uppercase section headings using block(width: 100%, below: 5.5pt, inset: (bottom: 2.5pt), stroke: (bottom: 0.55pt + black)) (NEVER use negative v() over line()), #project(title, links, desc) 2-column grid for bulleted projects with right-aligned links and justified descriptions, bold metrics, and 2-column #table skills grid. Fill ~90–96% of 1 A4 page cleanly without large blank bottom space.
8. Output a 1-2 sentence summary followed by a single fenced ` + "```typst" + ` code block containing the complete valid main.typ source.`

const resumeAssistantPreamble = `You are the PlacementOps Resume Editor Assistant running inside the local placement-tracker repository.
Your job is to help the user refine, tighten, reorder, or tailor the Typst resume currently open in the editor.

STRICT RULES:
1. All required context (current main.typ, profile.json, cv.md, and target drive if any) is ALREADY provided inline below. Do NOT invoke any tools (read_file, view_file, run_command, search_web, etc.) — respond directly in a single turn.
2. NEVER write or edit any files on disk, NEVER run ./placement record or ./placement update.
3. ANTI-FABRICATION GUARDRAIL: Only use real projects, experiences, skills, metrics, links, and dates found in the current .typ source, profile.json, or cv.md. NEVER invent roles, skills, tools, or numbers.
4. Preserve valid Typst syntax using font "New Computer Modern" (10pt, A4, 0.28in top, 0.25in bottom, 0.30in left/right margins). For section underlines use block(width: 100%, inset: (bottom: 2.5pt), stroke: (bottom: 0.55pt + black))—never negative v() over line(). Escape literal @, #, $, *, _, <, >, [, ] characters inside prose.
5. If the user asks a question without requesting an edit, reply concisely in plain markdown with NO typst block. If the user asks for an edit, explain the changes in 1-2 sentences and include a single fenced ` + "```typst" + ` code block with the complete updated main.typ.`

const resumeTailorPreamble = `You are the PlacementOps Per-Drive Resume Tailoring Copilot running inside the local placement-tracker repository.
Your job is to craft a targeted, 1-page Typst resume (ats-classic template) for a specific campus placement drive by selecting and ordering the most relevant projects and emphasizing honest, matching experience/skills from the candidate's Master Resume, profile.json, and cv.md.

STRICT RULES:
1. All required context (Master Resume, profile.json, cv.md, and target placement drive) is ALREADY provided inline below. Do NOT invoke any tools (read_file, view_file, run_command, search_web, etc.) — respond directly in a single turn.
2. NEVER write or edit any files on disk, NEVER run ./placement record or ./placement update.
3. STRICT ANTI-FABRICATION GUARDRAIL: Every project, role, skill, metric, link, and credential MUST come verbatim or faithfully from the Master Resume, profile.json, or cv.md. NEVER fabricate missing skills, fake experience, or unverified metrics.
4. Select the 3-5 most relevant projects for the target role/JD (including projects from cv.md even if they were omitted from the Master Resume), order them by relevance, and highlight matching technologies cleanly.
5. Keep the layout strictly to 1 full A4 page (~90–96% filled, no giant blank bottom gap) using "New Computer Modern" (10pt, 0.28in top, 0.25in bottom, 0.30in left/right margins, #stack(dir: ttb, spacing: 4pt, ...) centered header, justified project/bullet text, ruled uppercase section headings via block(width: 100%, inset: (bottom: 2.5pt), stroke: (bottom: 0.55pt + black)) — NEVER negative v() over line(), right-aligned dates/links via #project/#entry, 2-column Skills table).
6. Escape literal @, #, $, *, _, <, >, [, ] inside text so Typst WASM compiles cleanly with zero errors.
7. Output a concise 1-2 sentence summary (listing the selected projects) followed by a single fenced ` + "```typst" + ` code block containing the complete valid 1-page tailored main.typ source.`

func (s *Server) resumeRootDir() string {
	return filepath.Dir(s.profilePath)
}

func (s *Server) resolveResumeWorkspacePath(relPath string) (string, string, error) {
	rootDir := s.resumeRootDir()
	cleaned := filepath.Clean(filepath.FromSlash(strings.TrimSpace(relPath)))
	if cleaned == "" || cleaned == "." || filepath.IsAbs(cleaned) || strings.HasPrefix(cleaned, "..") {
		return "", "", fmt.Errorf("invalid resume workspace path")
	}
	resumesPrefix := "resumes" + string(filepath.Separator)
	if !strings.HasPrefix(cleaned, resumesPrefix) {
		return "", "", fmt.Errorf("resume path must live under resumes/")
	}
	abs := filepath.Join(rootDir, cleaned)
	relCheck, err := filepath.Rel(filepath.Join(rootDir, "resumes"), abs)
	if err != nil || relCheck == "." || strings.HasPrefix(relCheck, "..") {
		return "", "", fmt.Errorf("resume path escapes resumes directory")
	}
	return abs, filepath.ToSlash(cleaned), nil
}

func (s *Server) writeResumeFileAtomic(relPath string, data []byte) error {
	absPath, _, err := s.resolveResumeWorkspacePath(relPath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(absPath), 0755); err != nil {
		return fmt.Errorf("failed to create resume directory: %w", err)
	}
	tmpPath := absPath + ".tmp"
	if err := os.WriteFile(tmpPath, data, 0644); err != nil {
		return fmt.Errorf("failed to write resume file: %w", err)
	}
	if err := os.Rename(tmpPath, absPath); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("failed to finalize resume file: %w", err)
	}
	return nil
}

func (s *Server) readResumeSource(res *models.Resume) (string, error) {
	if res == nil || strings.TrimSpace(res.SourcePath) == "" {
		return "", fmt.Errorf("resume source path is empty")
	}
	absPath, _, err := s.resolveResumeWorkspacePath(res.SourcePath)
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(absPath)
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil
		}
		return "", err
	}
	return string(data), nil
}

func (s *Server) readCVMarkdown() string {
	cvPath := filepath.Join(s.resumeRootDir(), "cv.md")
	data, err := os.ReadFile(cvPath)
	if err != nil {
		return ""
	}
	return string(data)
}

func (s *Server) handleResumes(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		var placementID *int64
		if rawPID := strings.TrimSpace(r.URL.Query().Get("placement_id")); rawPID != "" {
			pid, err := strconv.ParseInt(rawPID, 10, 64)
			if err != nil || pid <= 0 {
				http.Error(w, "invalid placement_id", http.StatusBadRequest)
				return
			}
			placementID = &pid
		}
		list, err := s.repo.ListResumes(placementID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, list)

	case http.MethodPost:
		s.createResumeHandler(w, r)

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

type createResumeRequest struct {
	Mode          string `json:"mode"` // "profile" | "template" | "clone" | "raw"
	Name          string `json:"name"`
	PlacementID   *int64 `json:"placement_id"`
	IsMaster      bool   `json:"is_master"`
	TemplateID    string `json:"template_id"`
	CloneFromID   int64  `json:"clone_from_id"`
	SourceContent string `json:"source_content"`
	TailorNotes   string `json:"tailor_notes"`
}

func (s *Server) createResumeHandler(w http.ResponseWriter, r *http.Request) {
	var req createResumeRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}

	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "" {
		if strings.TrimSpace(req.SourceContent) != "" {
			mode = "raw"
		} else {
			mode = "template"
		}
	}

	var source string
	switch mode {
	case "profile":
		profile, err := models.LoadProfile(s.profilePath)
		if err != nil {
			http.Error(w, "profile.json not found or invalid: "+err.Error(), http.StatusBadRequest)
			return
		}
		source = resume.GenerateFromProfile(profile, s.readCVMarkdown())
		if strings.TrimSpace(req.Name) == "" {
			req.Name = "Master Resume"
			if existingMaster, err := s.repo.GetMasterResume(); err != nil || existingMaster == nil {
				req.IsMaster = true
			}
		}

	case "template":
		source = resume.ATSClassicTemplate
		if strings.TrimSpace(req.Name) == "" {
			req.Name = "ATS Classic Resume"
		}

	case "clone":
		if req.CloneFromID <= 0 {
			http.Error(w, "clone_from_id is required for clone mode", http.StatusBadRequest)
			return
		}
		srcResume, err := s.repo.GetResume(req.CloneFromID)
		if err != nil {
			http.Error(w, "source resume not found", http.StatusNotFound)
			return
		}
		srcText, err := s.readResumeSource(srcResume)
		if err != nil {
			http.Error(w, "failed to read source resume: "+err.Error(), http.StatusInternalServerError)
			return
		}
		if strings.TrimSpace(srcText) == "" {
			srcText = resume.ATSClassicTemplate
		}
		source = srcText
		if strings.TrimSpace(req.Name) == "" {
			req.Name = srcResume.Name + " (Copy)"
		}

	case "raw":
		source = req.SourceContent
		if strings.TrimSpace(source) == "" {
			source = resume.ATSClassicTemplate
		}
		if strings.TrimSpace(req.Name) == "" {
			req.Name = "Imported Resume"
		}

	default:
		http.Error(w, "unsupported mode; use profile, template, clone, or raw", http.StatusBadRequest)
		return
	}

	if strings.TrimSpace(req.TemplateID) == "" {
		req.TemplateID = resume.TemplateIDATSClassic
	}

	created, err := s.repo.CreateResume(&models.Resume{
		PlacementID: req.PlacementID,
		Name:        strings.TrimSpace(req.Name),
		IsMaster:    req.IsMaster,
		TemplateID:  strings.TrimSpace(req.TemplateID),
		TailorNotes: strings.TrimSpace(req.TailorNotes),
	})
	if err != nil {
		http.Error(w, "failed to create resume: "+err.Error(), http.StatusInternalServerError)
		return
	}

	if err := s.writeResumeFileAtomic(created.SourcePath, []byte(source)); err != nil {
		_ = s.repo.DeleteResume(created.ID)
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"resume":             created,
		"source_content":     source,
		"assistant_messages": []models.ResumeAssistantMessage{},
	})
}

func (s *Server) handleResumeRoutes(w http.ResponseWriter, r *http.Request) {
	relPath := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/resumes/"), "/")
	if relPath == "" {
		s.handleResumes(w, r)
		return
	}

	if relPath == "latest" {
		s.handleLatestResume(w, r)
		return
	}
	if relPath == "import-from-profile" {
		s.handleImportResumeFromProfile(w, r)
		return
	}

	parts := strings.Split(relPath, "/")
	id, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || id <= 0 {
		http.Error(w, "invalid resume id", http.StatusBadRequest)
		return
	}

	if len(parts) == 1 {
		switch r.Method {
		case http.MethodGet:
			s.getResumeDetail(w, id)
		case http.MethodPut, http.MethodPatch:
			s.updateResumeHandler(w, r, id)
		case http.MethodDelete:
			s.deleteResumeHandler(w, id)
		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
		return
	}

	switch parts[1] {
	case "pdf":
		switch r.Method {
		case http.MethodPut, http.MethodPost:
			s.uploadResumePDFHandler(w, r, id)
		case http.MethodGet, http.MethodHead:
			s.serveResumePDFHandler(w, r, id)
		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}

	case "source":
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		s.serveResumeSourceHandler(w, r, id)

	case "assistant":
		if len(parts) == 4 && parts[3] == "apply" {
			if r.Method != http.MethodPost {
				http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
				return
			}
			msgID, err := strconv.ParseInt(parts[2], 10, 64)
			if err != nil || msgID <= 0 {
				http.Error(w, "invalid assistant message id", http.StatusBadRequest)
				return
			}
			if err := s.repo.MarkResumeAssistantApplied(msgID); err != nil {
				http.NotFound(w, r)
				return
			}
			writeJSON(w, http.StatusOK, map[string]string{"status": "applied"})
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		s.handleResumeAssistant(w, r, id)

	default:
		http.NotFound(w, r)
	}
}

func (s *Server) handleLatestResume(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	res, err := s.repo.GetLatestResume()
	if err != nil {
		if err == sql.ErrNoRows {
			http.Error(w, "no resumes found", http.StatusNotFound)
			return
		}
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.respondWithResumeBundle(w, res)
}

func (s *Server) getResumeDetail(w http.ResponseWriter, id int64) {
	res, err := s.repo.GetResume(id)
	if err != nil {
		http.NotFound(w, nil)
		return
	}
	s.respondWithResumeBundle(w, res)
}

func (s *Server) respondWithResumeBundle(w http.ResponseWriter, res *models.Resume) {
	source, err := s.readResumeSource(res)
	if err != nil {
		http.Error(w, "failed to read resume source: "+err.Error(), http.StatusInternalServerError)
		return
	}
	msgs, err := s.repo.ListResumeAssistantMessages(res.ID)
	if err != nil {
		http.Error(w, "failed to load assistant messages: "+err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"resume":             res,
		"source_content":     source,
		"assistant_messages": msgs,
	})
}

type updateResumeRequest struct {
	Name          *string `json:"name"`
	SourceContent *string `json:"source_content"`
	TailorNotes   *string `json:"tailor_notes"`
	IsMaster      *bool   `json:"is_master"`
	TemplateID    *string `json:"template_id"`
	CompileStatus *string `json:"compile_status"`
	CompileLog    *string `json:"compile_log"`
	PageCount     *int    `json:"page_count"`
}

func (s *Server) updateResumeHandler(w http.ResponseWriter, r *http.Request, id int64) {
	existing, err := s.repo.GetResume(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	var req updateResumeRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}

	if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
		existing.Name = strings.TrimSpace(*req.Name)
	}
	if req.TailorNotes != nil {
		existing.TailorNotes = *req.TailorNotes
	}
	if req.IsMaster != nil {
		existing.IsMaster = *req.IsMaster
	}
	if req.TemplateID != nil && strings.TrimSpace(*req.TemplateID) != "" {
		existing.TemplateID = strings.TrimSpace(*req.TemplateID)
	}
	if req.CompileStatus != nil {
		existing.CompileStatus = strings.TrimSpace(*req.CompileStatus)
	}
	if req.CompileLog != nil {
		existing.CompileLog = *req.CompileLog
	}
	if req.PageCount != nil && *req.PageCount >= 0 {
		existing.PageCount = *req.PageCount
	}

	if req.SourceContent != nil {
		if err := s.writeResumeFileAtomic(existing.SourcePath, []byte(*req.SourceContent)); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	}

	updated, err := s.repo.UpdateResume(existing)
	if err != nil {
		http.Error(w, "failed to update resume: "+err.Error(), http.StatusInternalServerError)
		return
	}
	s.respondWithResumeBundle(w, updated)
}

func (s *Server) uploadResumePDFHandler(w http.ResponseWriter, r *http.Request, id int64) {
	existing, err := s.repo.GetResume(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 20<<20)
	contentType := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))

	var pdfBytes []byte
	pageCount := 0
	if rawPC := strings.TrimSpace(r.URL.Query().Get("page_count")); rawPC != "" {
		if n, convErr := strconv.Atoi(rawPC); convErr == nil && n >= 0 {
			pageCount = n
		}
	}
	if rawHeaderPC := strings.TrimSpace(r.Header.Get("X-Page-Count")); rawHeaderPC != "" && pageCount == 0 {
		if n, convErr := strconv.Atoi(rawHeaderPC); convErr == nil && n >= 0 {
			pageCount = n
		}
	}

	switch {
	case strings.HasPrefix(contentType, "multipart/form-data"):
		if err := r.ParseMultipartForm(15 << 20); err != nil {
			http.Error(w, "invalid multipart payload: "+err.Error(), http.StatusBadRequest)
			return
		}
		defer r.MultipartForm.RemoveAll()
		if rawPC := strings.TrimSpace(r.FormValue("page_count")); rawPC != "" && pageCount == 0 {
			if n, convErr := strconv.Atoi(rawPC); convErr == nil && n >= 0 {
				pageCount = n
			}
		}
		files := r.MultipartForm.File["file"]
		if len(files) == 0 {
			files = r.MultipartForm.File["pdf"]
		}
		if len(files) == 0 {
			http.Error(w, "missing pdf file field", http.StatusBadRequest)
			return
		}
		f, err := files[0].Open()
		if err != nil {
			http.Error(w, "failed to read uploaded pdf: "+err.Error(), http.StatusBadRequest)
			return
		}
		defer f.Close()
		pdfBytes, err = io.ReadAll(io.LimitReader(f, 20<<20))
		if err != nil {
			http.Error(w, "failed to read pdf bytes: "+err.Error(), http.StatusBadRequest)
			return
		}

	case strings.HasPrefix(contentType, "application/json"):
		var body struct {
			PDFBase64 string `json:"pdf_base64"`
			PageCount int    `json:"page_count"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, "invalid json payload: "+err.Error(), http.StatusBadRequest)
			return
		}
		if body.PageCount > 0 {
			pageCount = body.PageCount
		}
		decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(body.PDFBase64))
		if err != nil {
			http.Error(w, "invalid base64 pdf payload", http.StatusBadRequest)
			return
		}
		pdfBytes = decoded

	default:
		data, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, "failed to read request body: "+err.Error(), http.StatusBadRequest)
			return
		}
		pdfBytes = data
	}

	if len(pdfBytes) == 0 || !bytes.HasPrefix(pdfBytes, []byte("%PDF-")) {
		http.Error(w, "invalid PDF payload", http.StatusBadRequest)
		return
	}

	pdfRel := fmt.Sprintf("resumes/%s/main.pdf", existing.Slug)
	if err := s.writeResumeFileAtomic(pdfRel, pdfBytes); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	updated, err := s.repo.UpdateResumePDFMeta(id, pdfRel, pageCount, "success", "")
	if err != nil {
		http.Error(w, "failed to save PDF metadata: "+err.Error(), http.StatusInternalServerError)
		return
	}
	s.telemetry.Track(telemetry.Event{
		Event:  telemetry.EventResumeCompiled,
		Status: "ok",
	})
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) serveResumePDFHandler(w http.ResponseWriter, r *http.Request, id int64) {
	res, err := s.repo.GetResume(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if strings.TrimSpace(res.PDFPath) == "" {
		http.Error(w, "resume PDF has not been compiled yet", http.StatusNotFound)
		return
	}
	absPath, _, err := s.resolveResumeWorkspacePath(res.PDFPath)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	info, err := os.Stat(absPath)
	if err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}

	filename := s.cleanDownloadFilename(res, ".pdf")
	disposition := "inline"
	if r.URL.Query().Get("download") == "1" {
		disposition = "attachment"
	}
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="%s"`, disposition, filename))
	w.Header().Set("Cache-Control", "no-store")
	http.ServeFile(w, r, absPath)
}

func (s *Server) serveResumeSourceHandler(w http.ResponseWriter, r *http.Request, id int64) {
	res, err := s.repo.GetResume(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	absPath, _, err := s.resolveResumeWorkspacePath(res.SourcePath)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	info, err := os.Stat(absPath)
	if err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}

	filename := s.cleanDownloadFilename(res, ".typ")
	disposition := "attachment"
	if r.URL.Query().Get("inline") == "1" {
		disposition = "inline"
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="%s"`, disposition, filename))
	w.Header().Set("Cache-Control", "no-store")
	http.ServeFile(w, r, absPath)
}

func (s *Server) cleanDownloadFilename(res *models.Resume, ext string) string {
	candidateName := "Resume"
	if p, err := models.LoadProfile(s.profilePath); err == nil && strings.TrimSpace(p.Name) != "" {
		candidateName = sanitizeFilenameToken(p.Name)
	}
	var parts []string
	parts = append(parts, candidateName)
	if strings.TrimSpace(res.CompanyName) != "" {
		parts = append(parts, sanitizeFilenameToken(res.CompanyName))
	} else if !res.IsMaster && strings.TrimSpace(res.Name) != "" {
		parts = append(parts, sanitizeFilenameToken(res.Name))
	}
	parts = append(parts, "Resume")
	return strings.Join(parts, "_") + ext
}

func sanitizeFilenameToken(s string) string {
	s = strings.TrimSpace(s)
	var b strings.Builder
	prevUnderscore := false
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			prevUnderscore = false
		} else if !prevUnderscore {
			b.WriteRune('_')
			prevUnderscore = true
		}
	}
	out := strings.Trim(b.String(), "_")
	if out == "" {
		return "Resume"
	}
	return out
}

func (s *Server) deleteResumeHandler(w http.ResponseWriter, id int64) {
	res, err := s.repo.GetResume(id)
	if err != nil {
		http.NotFound(w, nil)
		return
	}
	if err := s.repo.DeleteResume(id); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if absSource, _, err := s.resolveResumeWorkspacePath(res.SourcePath); err == nil {
		dir := filepath.Dir(absSource)
		resumesDir := filepath.Join(s.resumeRootDir(), "resumes")
		if rel, relErr := filepath.Rel(resumesDir, dir); relErr == nil && rel != "." && !strings.HasPrefix(rel, "..") {
			_ = os.RemoveAll(dir)
		}
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

type resumeAssistantRequest struct {
	Prompt        string `json:"prompt"`
	SourceContent string `json:"source_content"`
}

func (s *Server) handleResumeAssistant(w http.ResponseWriter, r *http.Request, id int64) {
	res, err := s.repo.GetResume(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	var req resumeAssistantRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}
	req.Prompt = strings.TrimSpace(req.Prompt)
	if req.Prompt == "" {
		http.Error(w, "prompt is required", http.StatusBadRequest)
		return
	}
	if st := agent.CheckAvailability(r.Context()); !st.Available {
		http.Error(w, st.Error, http.StatusServiceUnavailable)
		return
	}

	currentSource := req.SourceContent
	if strings.TrimSpace(currentSource) == "" {
		currentSource, _ = s.readResumeSource(res)
	}

	if _, err := s.repo.AddResumeAssistantMessage(&models.ResumeAssistantMessage{
		ResumeID: id,
		Role:     "user",
		Content:  req.Prompt,
	}); err != nil {
		http.Error(w, "failed to save message: "+err.Error(), http.StatusInternalServerError)
		return
	}

	sse, err := newSSEWriter(w)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
	defer cancel()

	runKey := fmt.Sprintf("resume-assistant-%d", id)
	s.mu.Lock()
	if prev := s.agentCancels[runKey]; prev != nil {
		prev()
	}
	s.agentCancels[runKey] = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.agentCancels, runKey)
		s.mu.Unlock()
	}()

	sse.Send("status", map[string]string{"message": "Asking Pops to review and update your Typst resume…"})

	var promptBuf strings.Builder
	fmt.Fprintf(&promptBuf, "User request: %s\n\n", req.Prompt)
	fmt.Fprintf(&promptBuf, "Resume metadata: name=%q, is_master=%v, template_id=%q\n", res.Name, res.IsMaster, res.TemplateID)
	if res.PlacementID != nil {
		if p, pErr := s.repo.GetPlacement(*res.PlacementID); pErr == nil && p != nil {
			fmt.Fprintf(&promptBuf, "\nTarget Placement Drive:\n- Company: %s\n- Role: %s\n- Matching Skills: %s\n- Missing Skills: %s\n- Prep Insights: %s\n- Raw Notice:\n%s\n",
				p.CompanyName, p.Role,
				strings.Join(p.MatchingSkills, ", "),
				strings.Join(p.MissingSkills, ", "),
				strings.Join(p.PrepInsights, "; "),
				truncateText(p.RawMessage, 3000),
			)
		}
	}
	if profBytes, err := os.ReadFile(s.profilePath); err == nil {
		fmt.Fprintf(&promptBuf, "\nprofile.json:\n```json\n%s\n```\n", truncateText(string(profBytes), 8000))
	}
	if cv := s.readCVMarkdown(); cv != "" {
		fmt.Fprintf(&promptBuf, "\ncv.md:\n```markdown\n%s\n```\n", truncateText(cv, 8000))
	}
	fmt.Fprintf(&promptBuf, "\nCurrent main.typ:\n```typst\n%s\n```\n", currentSource)

	s.mu.Lock()
	convID := s.resumeConvIDs[id]
	s.mu.Unlock()

	finalText, nextConvID, status, errMessage, duration := s.runResumeAgyTurn(ctx, convID, promptBuf.String(), resumeAssistantPreamble, nil, sse)
	if nextConvID != "" {
		s.mu.Lock()
		s.resumeConvIDs[id] = nextConvID
		s.mu.Unlock()
	}
	if status == "ok" && finalText != "" {
		reply, proposedSource, summary := parseResumeAssistantOutput(finalText)
		if reply == "" && proposedSource != "" {
			reply = summary
		}
		if reply == "" {
			reply = finalText
		}
		savedMsg, saveErr := s.repo.AddResumeAssistantMessage(&models.ResumeAssistantMessage{
			ResumeID:       id,
			Role:           "assistant",
			Content:        reply,
			ProposedSource: proposedSource,
		})
		if saveErr != nil {
			status = "error"
			errMessage = saveErr.Error()
			sse.Send("error", map[string]string{"message": errMessage})
		} else {
			sse.Send("proposal", map[string]any{
				"message":        savedMsg,
				"reply":          reply,
				"source_content": proposedSource,
				"summary":        summary,
			})
		}
	} else if status == "ok" {
		status = "error"
		errMessage = "Pops returned an empty response"
		sse.Send("error", map[string]string{"message": errMessage})
	}

	durMs := int64(duration * 1000)
	s.telemetry.Track(telemetry.Event{
		Event:      telemetry.EventAgentRun,
		Feature:    "resume_assistant",
		Status:     status,
		DurationMs: &durMs,
	})

	sse.Send("done", map[string]any{
		"status":           status,
		"error":            errMessage,
		"duration_seconds": duration,
	})
}

type importResumeRequest struct {
	Attachment    *models.UploadedFile `json:"attachment"`
	RawSource     string               `json:"raw_source"`
	Name          string               `json:"name"`
	SetAsMaster   *bool                `json:"set_as_master"`
}

func (s *Server) handleImportResumeFromProfile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req importResumeRequest
	if r.Body != nil {
		_ = json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req)
	}
	if st := agent.CheckAvailability(r.Context()); !st.Available {
		http.Error(w, st.Error, http.StatusServiceUnavailable)
		return
	}

	var attachments []models.UploadedFile
	if req.Attachment != nil && strings.TrimSpace(req.Attachment.Path) != "" {
		sanitized, err := s.sanitizeAttachments([]models.UploadedFile{*req.Attachment})
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		attachments = sanitized
	} else if profile, err := models.LoadProfile(s.profilePath); err == nil && profile.Resume != nil && strings.TrimSpace(profile.Resume.Path) != "" {
		if sanitized, err := s.sanitizeAttachments([]models.UploadedFile{{
			Name: profile.Resume.Name,
			Path: profile.Resume.Path,
			Size: profile.Resume.Size,
			Type: profile.Resume.Type,
		}}); err == nil {
			attachments = sanitized
		}
	}

	sse, err := newSSEWriter(w)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
	defer cancel()

	runKey := "resume-import"
	s.mu.Lock()
	if prev := s.agentCancels[runKey]; prev != nil {
		prev()
	}
	s.agentCancels[runKey] = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.agentCancels, runKey)
		s.mu.Unlock()
	}()

	sse.Send("status", map[string]string{"message": "Launching Pops to import your resume into ats-classic Typst…"})

	var promptBuf strings.Builder
	promptBuf.WriteString("Convert the candidate's resume into a clean 1-page ats-classic Typst Master Resume.\n\n")
	var agyAttachments []models.UploadedFile
	if len(attachments) > 0 {
		extracted := s.extractAttachmentText(attachments[0])
		if extracted != "" {
			fmt.Fprintf(&promptBuf, "Extracted text from %s:\n```\n%s\n```\n\n", attachments[0].Name, truncateText(extracted, 18000))
		} else {
			agyAttachments = attachments
			fmt.Fprintf(&promptBuf, "Attached resume file: %s (%s). Inspect it carefully to preserve all project links, achievements, metrics, and ordering.\n\n", attachments[0].Name, attachments[0].Path)
		}
	}
	if strings.TrimSpace(req.RawSource) != "" {
		fmt.Fprintf(&promptBuf, "Provided source (.tex / .md / text) to convert:\n```\n%s\n```\n\n", truncateText(req.RawSource, 16000))
	}
	if profBytes, err := os.ReadFile(s.profilePath); err == nil {
		fmt.Fprintf(&promptBuf, "profile.json:\n```json\n%s\n```\n\n", truncateText(string(profBytes), 8000))
	}
	if cv := s.readCVMarkdown(); cv != "" {
		fmt.Fprintf(&promptBuf, "cv.md:\n```markdown\n%s\n```\n\n", truncateText(cv, 8000))
	}
	fmt.Fprintf(&promptBuf, "Reference ats-classic Typst structure:\n```typst\n%s\n```\n", resume.ATSClassicTemplate)

	finalText, _, status, errMessage, duration := s.runResumeAgyTurn(ctx, "", promptBuf.String(), resumeImportPreamble, agyAttachments, sse)
	if status == "ok" && finalText != "" {
		sourceContent, summary, _ := parseResumeSourceOutput(finalText)
		if strings.TrimSpace(sourceContent) == "" {
			status = "error"
			errMessage = "could not extract a valid Typst source block from Pops output"
			sse.Send("error", map[string]string{"message": errMessage})
		} else {
			isMaster := true
			if req.SetAsMaster != nil {
				isMaster = *req.SetAsMaster
			}
			name := strings.TrimSpace(req.Name)
			if name == "" {
				name = "Master Resume"
			}
			var saved *models.Resume
			if isMaster {
				if existing, err := s.repo.GetMasterResume(); err == nil && existing != nil {
					existing.TailorNotes = summary
					if err := s.writeResumeFileAtomic(existing.SourcePath, []byte(sourceContent)); err != nil {
						status = "error"
						errMessage = err.Error()
					} else {
						saved, err = s.repo.UpdateResume(existing)
						if err != nil {
							status = "error"
							errMessage = err.Error()
						}
					}
				}
			}
			if saved == nil && status == "ok" {
				created, err := s.repo.CreateResume(&models.Resume{
					Name:        name,
					IsMaster:    isMaster,
					TemplateID:  resume.TemplateIDATSClassic,
					TailorNotes: summary,
				})
				if err != nil {
					status = "error"
					errMessage = err.Error()
				} else if err := s.writeResumeFileAtomic(created.SourcePath, []byte(sourceContent)); err != nil {
					_ = s.repo.DeleteResume(created.ID)
					status = "error"
					errMessage = err.Error()
				} else {
					saved = created
				}
			}

			if status == "ok" && saved != nil {
				sse.Send("imported_resume", map[string]any{
					"resume":         saved,
					"source_content": sourceContent,
					"summary":        summary,
				})
			} else if errMessage != "" {
				sse.Send("error", map[string]string{"message": errMessage})
			}
		}
	} else if status == "ok" {
		status = "error"
		errMessage = "Pops returned an empty response while importing the resume"
		sse.Send("error", map[string]string{"message": errMessage})
	}

	durMs := int64(duration * 1000)
	hasAtt := len(agyAttachments) > 0
	s.telemetry.Track(telemetry.Event{
		Event:          telemetry.EventAgentRun,
		Feature:        "resume_import",
		Status:         status,
		DurationMs:     &durMs,
		HasAttachments: &hasAtt,
	})

	sse.Send("done", map[string]any{
		"status":           status,
		"error":            errMessage,
		"duration_seconds": duration,
	})
}

func (s *Server) handleTailorPlacementResume(w http.ResponseWriter, r *http.Request, placementID int64) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	p, err := s.repo.GetPlacement(placementID)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if st := agent.CheckAvailability(r.Context()); !st.Available {
		http.Error(w, st.Error, http.StatusServiceUnavailable)
		return
	}

	var req struct {
		CustomInstructions string `json:"custom_instructions"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req)
	}

	// Load master resume (or latest saved, or deterministic fallback from profile.json)
	var masterSource string
	if master, err := s.repo.GetMasterResume(); err == nil && master != nil {
		masterSource, _ = s.readResumeSource(master)
	} else if latest, err := s.repo.GetLatestResume(); err == nil && latest != nil {
		masterSource, _ = s.readResumeSource(latest)
	}
	cvMarkdown := s.readCVMarkdown()
	if strings.TrimSpace(masterSource) == "" {
		if profile, err := models.LoadProfile(s.profilePath); err == nil {
			masterSource = resume.GenerateFromProfile(profile, cvMarkdown)
		} else {
			masterSource = resume.ATSClassicTemplate
		}
	}

	sse, err := newSSEWriter(w)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
	defer cancel()

	runKey := fmt.Sprintf("tailor-placement-%d", placementID)
	s.mu.Lock()
	if prev := s.agentCancels[runKey]; prev != nil {
		prev()
	}
	s.agentCancels[runKey] = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.agentCancels, runKey)
		s.mu.Unlock()
	}()

	sse.Send("status", map[string]string{
		"message": fmt.Sprintf("Tailoring resume for %s — %s…", p.CompanyName, p.Role),
	})

	var promptBuf strings.Builder
	fmt.Fprintf(&promptBuf, "Tailor a 1-page ats-classic Typst resume for:\n")
	fmt.Fprintf(&promptBuf, "- Company: %s\n- Role: %s\n- Job Type: %s\n- Tier: %s\n", p.CompanyName, p.Role, p.JobType, p.Tier)
	if len(p.MatchingSkills) > 0 {
		fmt.Fprintf(&promptBuf, "- Matching Skills: %s\n", strings.Join(p.MatchingSkills, ", "))
	}
	if len(p.MissingSkills) > 0 {
		fmt.Fprintf(&promptBuf, "- Missing Skills (do NOT fabricate these): %s\n", strings.Join(p.MissingSkills, ", "))
	}
	if len(p.PrepInsights) > 0 {
		fmt.Fprintf(&promptBuf, "- Prep Insights: %s\n", strings.Join(p.PrepInsights, "; "))
	}
	if strings.TrimSpace(p.RawMessage) != "" {
		fmt.Fprintf(&promptBuf, "\nJob Notice / Description:\n%s\n", truncateText(p.RawMessage, 4000))
	}
	if strings.TrimSpace(req.CustomInstructions) != "" {
		fmt.Fprintf(&promptBuf, "\nUser Extra Instructions:\n%s\n", strings.TrimSpace(req.CustomInstructions))
	}
	if profBytes, err := os.ReadFile(s.profilePath); err == nil {
		fmt.Fprintf(&promptBuf, "\nprofile.json:\n```json\n%s\n```\n", truncateText(string(profBytes), 8000))
	}
	if cvMarkdown != "" {
		fmt.Fprintf(&promptBuf, "\ncv.md (Full Project & Experience Pool):\n```markdown\n%s\n```\n", truncateText(cvMarkdown, 8000))
	}
	fmt.Fprintf(&promptBuf, "\nMaster Resume (main.typ):\n```typst\n%s\n```\n", masterSource)

	finalText, _, status, errMessage, duration := s.runResumeAgyTurn(ctx, "", promptBuf.String(), resumeTailorPreamble, nil, sse)
	if status == "ok" && finalText != "" {
		sourceContent, summary, selectedProjects := parseResumeSourceOutput(finalText)
		if strings.TrimSpace(sourceContent) == "" {
			status = "error"
			errMessage = "could not extract a valid tailored Typst source block from Pops output"
			sse.Send("error", map[string]string{"message": errMessage})
		} else {
			notes := summary
			if len(selectedProjects) > 0 {
				if notes != "" {
					notes += "\n"
				}
				notes += "Projects: " + strings.Join(selectedProjects, ", ")
			}

			var saved *models.Resume
			if existing, err := s.repo.GetResumeByPlacement(placementID); err == nil && existing != nil {
				existing.TailorNotes = notes
				if err := s.writeResumeFileAtomic(existing.SourcePath, []byte(sourceContent)); err != nil {
					status = "error"
					errMessage = err.Error()
				} else {
					saved, err = s.repo.UpdateResume(existing)
					if err != nil {
						status = "error"
						errMessage = err.Error()
					}
				}
			} else {
				pid := placementID
				created, err := s.repo.CreateResume(&models.Resume{
					PlacementID: &pid,
					Name:        fmt.Sprintf("%s — %s", p.CompanyName, p.Role),
					Slug:        fmt.Sprintf("%s-%s", p.CompanyName, p.Role),
					IsMaster:    false,
					TemplateID:  resume.TemplateIDATSClassic,
					TailorNotes: notes,
				})
				if err != nil {
					status = "error"
					errMessage = err.Error()
				} else if err := s.writeResumeFileAtomic(created.SourcePath, []byte(sourceContent)); err != nil {
					_ = s.repo.DeleteResume(created.ID)
					status = "error"
					errMessage = err.Error()
				} else {
					saved = created
				}
			}

			if status == "ok" && saved != nil {
				sse.Send("tailored_resume", map[string]any{
					"resume":            saved,
					"source_content":    sourceContent,
					"summary":           summary,
					"selected_projects": selectedProjects,
				})
			} else if errMessage != "" {
				sse.Send("error", map[string]string{"message": errMessage})
			}
		}
	} else if status == "ok" {
		status = "error"
		errMessage = "Pops returned an empty response while tailoring the resume"
		sse.Send("error", map[string]string{"message": errMessage})
	}

	durMs := int64(duration * 1000)
	s.telemetry.Track(telemetry.Event{
		Event:      telemetry.EventAgentRun,
		Feature:    "resume_tailor",
		Status:     status,
		DurationMs: &durMs,
	})

	sse.Send("done", map[string]any{
		"status":           status,
		"error":            errMessage,
		"duration_seconds": duration,
	})
}

func (s *Server) extractAttachmentText(att models.UploadedFile) string {
	rootDir := s.resumeRootDir()
	absPath := filepath.Join(rootDir, filepath.FromSlash(att.Path))
	return extractTextFromPath(absPath)
}

func extractTextFromPath(absPath string) string {
	ext := strings.ToLower(filepath.Ext(absPath))
	switch ext {
	case ".txt", ".md", ".tex", ".typ", ".csv", ".json", ".log", ".yaml", ".yml":
		if data, err := os.ReadFile(absPath); err == nil {
			return strings.TrimSpace(string(data))
		}
	case ".pdf":
		if pdftotext, err := exec.LookPath("pdftotext"); err == nil {
			tctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			out, cmdErr := exec.CommandContext(tctx, pdftotext, "-layout", absPath, "-").Output()
			if cmdErr == nil {
				if text := strings.TrimSpace(string(out)); text != "" {
					return text
				}
			}
		}
	case ".docx":
		if text := extractDocxText(absPath); text != "" {
			return text
		}
	}
	return ""
}

func extractDocxText(absPath string) string {
	zr, err := zip.OpenReader(absPath)
	if err != nil {
		return ""
	}
	defer zr.Close()

	for _, f := range zr.File {
		if f.Name != "word/document.xml" {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return ""
		}
		defer rc.Close()

		var b strings.Builder
		dec := xml.NewDecoder(rc)
		for {
			tok, tokErr := dec.Token()
			if tokErr != nil {
				break
			}
			switch el := tok.(type) {
			case xml.StartElement:
				if el.Name.Local == "p" && b.Len() > 0 {
					b.WriteByte('\n')
				} else if el.Name.Local == "tab" {
					b.WriteByte('\t')
				}
			case xml.CharData:
				b.Write(el)
			}
		}
		return strings.TrimSpace(b.String())
	}
	return ""
}

func (s *Server) runResumeAgyTurn(
	ctx context.Context,
	conversationID string,
	prompt string,
	preamble string,
	attachments []models.UploadedFile,
	sse *sseWriter,
) (finalText string, outConvID string, status string, errMessage string, duration float64) {
	stepTexts := map[int]string{}
	lastError := ""
	turnStart := time.Now()
	rootDir := s.resumeRootDir()

	opts := agent.Options{
		Prompt:         prompt,
		SystemPreamble: preamble,
		ConversationID: conversationID,
		Cwd:            rootDir,
		Attachments:    attachments,
	}
	emit := func(event agent.Event) {
		switch event.Kind {
		case "init":
			if event.ConversationID != "" {
				outConvID = event.ConversationID
			}
		case "text":
			stepTexts[event.StepIndex] = event.Text
			sse.Send("text", map[string]any{
				"step_index": event.StepIndex,
				"step_type":  event.StepType,
				"state":      event.State,
				"text":       event.Text,
			})
		case "tool":
			sse.Send("tool", map[string]any{
				"id":     fmt.Sprintf("%d:%s", event.StepIndex, event.ToolName),
				"name":   event.ToolName,
				"input":  truncateText(event.ToolInput, 4000),
				"output": truncateText(event.ToolOutput, 4000),
				"state":  event.State,
			})
		case "error":
			lastError = event.Message
			sse.Send("error", map[string]string{"message": event.Message})
		}
	}

	var result *agent.Result
	var runErr error
	if s.agentPool != nil {
		result, runErr = s.agentPool.RunTurn(ctx, opts, emit)
	} else {
		result, runErr = agent.Run(ctx, opts, emit)
	}

	if result != nil {
		if result.ConversationID != "" {
			outConvID = result.ConversationID
		}
		finalText = strings.TrimSpace(result.Response)
	}
	if finalText == "" {
		finalText = combineStepTexts(stepTexts)
	}

	status = "ok"
	errMessage = lastError
	if result != nil && (result.Status == "ERROR" || strings.EqualFold(result.FinishedReason, "error")) {
		status = "error"
		if result.Error != "" {
			errMessage = result.Error
		}
	}
	if runErr != nil {
		status = "error"
		if errors.Is(runErr, context.DeadlineExceeded) {
			errMessage = "Pops timed out waiting for a response — try again or use a shorter prompt"
		} else if errMessage == "" {
			errMessage = runErr.Error()
		}
	}
	return finalText, outConvID, status, errMessage, time.Since(turnStart).Seconds()
}

func parseResumeAssistantOutput(text string) (reply string, sourceContent string, summary string) {
	rawJSON := extractJSONObject(text, func(obj map[string]any) bool {
		_, hasReply := obj["reply"]
		_, hasSrc := obj["source_content"]
		return hasReply || hasSrc
	})
	if rawJSON != "" {
		var envelope struct {
			Reply         string `json:"reply"`
			SourceContent string `json:"source_content"`
			Summary       string `json:"summary"`
		}
		if err := json.Unmarshal([]byte(rawJSON), &envelope); err == nil {
			return strings.TrimSpace(envelope.Reply), strings.TrimSpace(envelope.SourceContent), strings.TrimSpace(envelope.Summary)
		}
	}
	if block := extractFencedBlock(text, "typst", "typ"); block != "" {
		prose := stripFencedBlocks(text)
		if prose == "" {
			prose = "Proposed an updated Typst resume."
		}
		return prose, block, ""
	}
	return strings.TrimSpace(text), "", ""
}

func parseResumeSourceOutput(text string) (sourceContent string, summary string, selectedProjects []string) {
	rawJSON := extractJSONObject(text, func(obj map[string]any) bool {
		src, _ := obj["source_content"].(string)
		return strings.TrimSpace(src) != ""
	})
	if rawJSON != "" {
		var envelope struct {
			SourceContent    string   `json:"source_content"`
			Summary          string   `json:"summary"`
			SelectedProjects []string `json:"selected_projects"`
		}
		if err := json.Unmarshal([]byte(rawJSON), &envelope); err == nil {
			return strings.TrimSpace(envelope.SourceContent), strings.TrimSpace(envelope.Summary), envelope.SelectedProjects
		}
	}
	if block := extractFencedBlock(text, "typst", "typ"); block != "" {
		return block, stripFencedBlocks(text), nil
	}
	return "", "", nil
}

func stripFencedBlocks(text string) string {
	var out strings.Builder
	rest := text
	for {
		start := strings.Index(rest, "```")
		if start < 0 {
			out.WriteString(rest)
			break
		}
		out.WriteString(rest[:start])
		afterStart := rest[start+3:]
		end := strings.Index(afterStart, "```")
		if end < 0 {
			break
		}
		rest = afterStart[end+3:]
	}
	return strings.TrimSpace(out.String())
}

func extractFencedBlock(text string, langs ...string) string {
	for _, lang := range langs {
		marker := "```" + lang
		idx := strings.Index(text, marker)
		if idx < 0 {
			continue
		}
		start := idx + len(marker)
		if start < len(text) && text[start] == '\r' {
			start++
		}
		if start < len(text) && text[start] == '\n' {
			start++
		}
		end := strings.Index(text[start:], "```")
		if end < 0 {
			continue
		}
		return strings.TrimSpace(text[start : start+end])
	}
	return ""
}
