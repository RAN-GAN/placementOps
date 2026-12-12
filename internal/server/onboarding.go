package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"placement-tracker/internal/agent"
	"placement-tracker/internal/models"
	"placement-tracker/internal/telemetry"
)

const resumeParsePreamble = `You are the PlacementOps onboarding assistant running inside the local placement-tracker repository.
Your job is to inspect the user's attached resume file and extract structured candidate data into the profile.json schema.

STRICT RULES:
1. Read the attached resume file carefully (using your file/command tools if it is a PDF, DOCX, TXT, or Markdown file).
2. NEVER write, edit, or overwrite profile.json or any file in the repository. NEVER run ./placement record.
3. NEVER invent, guess, or fabricate values that are not explicitly present in the resume (especially CGPA, 10th/12th percentages, active/history backlogs, graduation year, min CTC, phone, email, LinkedIn, GitHub, or portfolio). Leave unknown strings as "" and unknown numbers as null (or omit them).
4. Categorize technical skills accurately into: languages, frontend, backend, databases, tools_and_devops, core_cs (plus optional systems_networking, security if clearly present).
5. Output a single fenced ` + "```json" + ` block with this exact top-level structure:
{
  "profile": {
    "name": "",
    "email": "",
    "phone": "",
    "location": "",
    "linkedin": "",
    "github": "",
    "portfolio": "",
    "coding_profiles": {
      "leetcode": "",
      "codeforces": "",
      "hackerrank": ""
    },
    "education": {
      "college": "",
      "degree": "",
      "branch": "",
      "branch_code": "",
      "graduation_year": 0,
      "current_semester": 0,
      "cgpa": 0,
      "tenth_percentage": 0,
      "twelfth_percentage": 0,
      "active_backlogs": 0,
      "history_of_backlogs": 0
    },
    "preferences": {
      "target_roles": [],
      "min_ctc_lpa": 0,
      "preferred_locations": [],
      "job_types": []
    },
    "skills": {
      "languages": [],
      "frontend": [],
      "backend": [],
      "databases": [],
      "tools_and_devops": [],
      "core_cs": []
    },
    "projects": [
      { "title": "", "tech_stack": [], "description": "" }
    ],
    "experience": [
      { "role": "", "company": "", "duration": "", "description": "" }
    ],
    "certifications": []
  },
  "missing_fields": ["education.tenth_percentage", "education.active_backlogs"],
  "extraction_notes": ["Short note on anything ambiguous or omitted from the resume."]
}`

var allowedResumeExts = map[string]bool{
	".pdf":  true,
	".doc":  true,
	".docx": true,
	".txt":  true,
	".md":   true,
}

func (s *Server) handleOnboardingStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	agyStatus := agent.CheckAvailability(r.Context())

	profileExists := false
	profileComplete := false
	var profileMap map[string]any
	if data, err := os.ReadFile(s.profilePath); err == nil && json.Valid(data) {
		profileExists = true
		_ = json.Unmarshal(data, &profileMap)
		profileComplete = isProfileConfigured(profileMap)
	}

	resumeInfo := map[string]any{"exists": false}
	if profileMap != nil {
		if resMap, ok := profileMap["resume"].(map[string]any); ok {
			if relPath, _ := resMap["path"].(string); relPath != "" {
				if absPath, cleanRel, err := s.resolveResumePath(relPath); err == nil {
					if info, statErr := os.Stat(absPath); statErr == nil && !info.IsDir() {
						resumeInfo = map[string]any{
							"exists":      true,
							"name":        stringOr(resMap["name"], filepath.Base(cleanRel)),
							"path":        cleanRel,
							"size":        info.Size(),
							"type":        stringOr(resMap["type"], ""),
							"uploaded_at": stringOr(resMap["uploaded_at"], ""),
						}
					}
				}
			}
		}
	}

	placementsCount := 0
	if metrics, err := s.repo.GetMetrics(); err == nil && metrics != nil {
		placementsCount = metrics.TotalDrives
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"profile_exists":   profileExists,
		"profile_complete": profileComplete,
		"missing_fields":   computeMissingProfileFields(profileMap),
		"agy":              agyStatus,
		"resume":           resumeInfo,
		"placements_count": placementsCount,
		"telemetry":        s.telemetryStatusSnapshot(),
	})
}

func (s *Server) handleProfileResume(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodPost:
		s.uploadProfileResume(w, r)
	case http.MethodGet, http.MethodHead:
		s.serveProfileResume(w, r)
	case http.MethodDelete:
		s.deleteProfileResume(w, r)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) uploadProfileResume(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 15<<20)
	if err := r.ParseMultipartForm(10 << 20); err != nil {
		http.Error(w, "failed to parse resume upload: "+err.Error(), http.StatusBadRequest)
		return
	}
	defer r.MultipartForm.RemoveAll()

	files := r.MultipartForm.File["file"]
	if len(files) == 0 {
		files = r.MultipartForm.File["files"]
	}
	if len(files) == 0 {
		http.Error(w, "no resume file uploaded", http.StatusBadRequest)
		return
	}

	fh := files[0]
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(fh.Filename)))
	if ext == "" || !allowedResumeExts[ext] {
		http.Error(w, "unsupported resume format; upload PDF, DOC, DOCX, TXT, or MD", http.StatusBadRequest)
		return
	}

	rootDir := filepath.Dir(s.profilePath)
	resumeDir := filepath.Join(rootDir, "data", "uploads", "resumes")
	saved, statusCode, err := saveMultipartFile(resumeDir, filepath.Join("data", "uploads", "resumes"), fh, allowedResumeExts)
	if err != nil {
		http.Error(w, err.Error(), statusCode)
		return
	}

	meta := models.ResumeMeta{
		Name:       saved.Name,
		Path:       saved.Path,
		Size:       saved.Size,
		Type:       saved.Type,
		UploadedAt: time.Now().UTC().Format(time.RFC3339),
	}

	// If profile.json already exists, attach the resume metadata atomically.
	_ = s.updateProfileResumeMeta(&meta)

	writeJSON(w, http.StatusOK, meta)
}

func (s *Server) serveProfileResume(w http.ResponseWriter, r *http.Request) {
	relPath := strings.TrimSpace(r.URL.Query().Get("path"))
	fileName := ""

	if relPath == "" {
		data, err := os.ReadFile(s.profilePath)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		var profileMap map[string]any
		if err := json.Unmarshal(data, &profileMap); err != nil {
			http.Error(w, "profile.json is not valid JSON", http.StatusInternalServerError)
			return
		}
		resMap, _ := profileMap["resume"].(map[string]any)
		if resMap != nil {
			relPath, _ = resMap["path"].(string)
			fileName, _ = resMap["name"].(string)
		}
	}

	if relPath == "" {
		http.NotFound(w, r)
		return
	}

	absPath, _, err := s.resolveResumePath(relPath)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	info, err := os.Stat(absPath)
	if err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}

	if fileName == "" {
		fileName = filepath.Base(absPath)
	}
	if ct := mime.TypeByExtension(filepath.Ext(absPath)); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	disposition := "inline"
	if r.URL.Query().Get("download") == "1" {
		disposition = "attachment"
	}
	safeDispName := strings.ReplaceAll(filepath.Base(fileName), `"`, "")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="%s"`, disposition, safeDispName))
	w.Header().Set("Cache-Control", "no-store")
	http.ServeFile(w, r, absPath)
}

func (s *Server) deleteProfileResume(w http.ResponseWriter, r *http.Request) {
	relPath := strings.TrimSpace(r.URL.Query().Get("path"))

	if data, err := os.ReadFile(s.profilePath); err == nil && json.Valid(data) {
		var profileMap map[string]any
		if err := json.Unmarshal(data, &profileMap); err == nil {
			if relPath == "" {
				if resMap, ok := profileMap["resume"].(map[string]any); ok {
					relPath, _ = resMap["path"].(string)
				}
			}
			delete(profileMap, "resume")
			if encoded, err := json.MarshalIndent(profileMap, "", "  "); err == nil {
				_ = writeProfileBytes(s.profilePath, append(encoded, '\n'))
			}
		}
	}

	if relPath != "" {
		if absPath, _, err := s.resolveResumePath(relPath); err == nil {
			_ = os.Remove(absPath)
		}
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Server) updateProfileResumeMeta(meta *models.ResumeMeta) error {
	data, err := os.ReadFile(s.profilePath)
	if err != nil {
		return err
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	if meta == nil {
		delete(obj, "resume")
	} else {
		raw, err := json.Marshal(meta)
		if err != nil {
			return err
		}
		obj["resume"] = raw
	}
	var buf bytes.Buffer
	encoded, err := json.MarshalIndent(obj, "", "  ")
	if err != nil {
		return err
	}
	buf.Write(encoded)
	buf.WriteByte('\n')
	return writeProfileBytes(s.profilePath, buf.Bytes())
}

func (s *Server) resolveResumePath(rawPath string) (string, string, error) {
	rootDir := filepath.Dir(s.profilePath)
	cleaned := filepath.Clean(filepath.FromSlash(strings.TrimSpace(rawPath)))
	if filepath.IsAbs(cleaned) {
		rel, err := filepath.Rel(rootDir, cleaned)
		if err != nil {
			return "", "", fmt.Errorf("resume path is outside workspace")
		}
		cleaned = rel
	}
	resumesPrefix := filepath.Join("data", "uploads", "resumes") + string(filepath.Separator)
	uploadsPrefix := filepath.Join("data", "uploads") + string(filepath.Separator)
	if !strings.HasPrefix(cleaned, resumesPrefix) && !strings.HasPrefix(cleaned, uploadsPrefix) {
		return "", "", fmt.Errorf("resume path must live under data/uploads")
	}
	abs := filepath.Join(rootDir, cleaned)
	return abs, filepath.ToSlash(cleaned), nil
}

type parseResumeRequest struct {
	Attachment models.UploadedFile `json:"attachment"`
}

func (s *Server) handleOnboardingParseResume(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req parseResumeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(req.Attachment.Path) == "" {
		http.Error(w, "attachment.path is required", http.StatusBadRequest)
		return
	}
	if st := agent.CheckAvailability(r.Context()); !st.Available {
		http.Error(w, st.Error, http.StatusServiceUnavailable)
		return
	}

	attachments, err := s.sanitizeAttachments([]models.UploadedFile{req.Attachment})
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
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

	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Minute)
	defer cancel()

	runKey := "onboarding-parse"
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

	sse.Send("status", map[string]string{"message": "Launching Pops to inspect your resume…"})

	stepTexts := map[int]string{}
	lastError := ""
	turnStart := time.Now()
	rootDir := filepath.Dir(s.profilePath)

	prompt := fmt.Sprintf("Parse the attached resume (%s) and return the extracted JSON matching the profile.json schema, along with missing_fields and extraction_notes.", attachments[0].Name)
	agyAttachments := attachments
	if extracted := s.extractAttachmentText(attachments[0]); extracted != "" {
		prompt = fmt.Sprintf("Extracted text from %s (do NOT invoke file/shell tools unless needed):\n```\n%s\n```\n\nReturn the extracted JSON matching the profile.json schema, along with missing_fields and extraction_notes.", attachments[0].Name, truncateText(extracted, 18000))
		agyAttachments = nil
	}

	opts := agent.Options{
		Prompt:         prompt,
		SystemPreamble: resumeParsePreamble,
		Cwd:            rootDir,
		Attachments:    agyAttachments,
		RunKey:         runKey,
	}
	emit := func(event agent.Event) {
		switch event.Kind {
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

	finalText := ""
	if result != nil {
		finalText = strings.TrimSpace(result.Response)
	}
	if finalText == "" {
		finalText = combineStepTexts(stepTexts)
	}

	status := "ok"
	errMessage := lastError
	if result != nil && (result.Status == "ERROR" || strings.EqualFold(result.FinishedReason, "error")) {
		status = "error"
		if result.Error != "" {
			errMessage = result.Error
		}
	}
	if runErr != nil {
		if errors.Is(runErr, context.Canceled) {
			status = "cancelled"
		} else {
			status = "error"
		}
		if errMessage == "" {
			errMessage = runErr.Error()
		}
	}

	if status == "ok" && finalText != "" {
		parsedProfile, modelMissing, notes, parseErr := extractParsedProfilePayload(finalText)
		if parseErr != nil {
			status = "error"
			errMessage = parseErr.Error()
			sse.Send("error", map[string]string{"message": errMessage})
		} else {
			combinedMissing := mergeStringSets(computeMissingProfileFields(parsedProfile), modelMissing)
			sse.Send("parsed_profile", map[string]any{
				"profile":          parsedProfile,
				"missing_fields":   combinedMissing,
				"extraction_notes": notes,
			})
		}
	} else if status == "ok" {
		status = "error"
		errMessage = "Pops returned an empty response while parsing the resume"
		sse.Send("error", map[string]string{"message": errMessage})
	}

	dur := time.Since(turnStart)
	durMs := dur.Milliseconds()
	hasAtt := true
	s.telemetry.Track(telemetry.Event{
		Event:          telemetry.EventAgentRun,
		Feature:        "onboarding_parse",
		Status:         status,
		DurationMs:     &durMs,
		HasAttachments: &hasAtt,
	})

	sse.Send("done", map[string]any{
		"status":           status,
		"error":            errMessage,
		"duration_seconds": dur.Seconds(),
	})
}

func extractParsedProfilePayload(text string) (map[string]any, []string, []string, error) {
	raw := extractJSONObject(text, func(obj map[string]any) bool {
		if _, ok := obj["profile"].(map[string]any); ok {
			return true
		}
		_, hasEdu := obj["education"].(map[string]any)
		_, hasSkills := obj["skills"].(map[string]any)
		return hasEdu || hasSkills
	})
	if raw == "" {
		return nil, nil, nil, fmt.Errorf("could not extract a valid profile JSON block from Pops output")
	}

	var envelope map[string]any
	if err := json.Unmarshal([]byte(raw), &envelope); err != nil {
		return nil, nil, nil, fmt.Errorf("invalid parsed profile JSON: %w", err)
	}

	var profileMap map[string]any
	if inner, ok := envelope["profile"].(map[string]any); ok {
		profileMap = inner
	} else {
		profileMap = envelope
	}

	normalizeParsedProfileMap(profileMap)
	return profileMap, toStringSlice(envelope["missing_fields"]), toStringSlice(envelope["extraction_notes"]), nil
}

func normalizeParsedProfileMap(profile map[string]any) {
	ensureMap := func(key string) map[string]any {
		if m, ok := profile[key].(map[string]any); ok && m != nil {
			return m
		}
		m := map[string]any{}
		profile[key] = m
		return m
	}

	_ = ensureMap("education")
	_ = ensureMap("preferences")
	skills := ensureMap("skills")
	for _, k := range []string{"languages", "frontend", "backend", "databases", "tools_and_devops", "core_cs"} {
		if _, exists := skills[k]; !exists {
			skills[k] = []string{}
		}
	}
	for _, k := range []string{"projects", "experience", "certifications"} {
		if _, exists := profile[k]; !exists || profile[k] == nil {
			profile[k] = []any{}
		}
	}
}

func isProfileConfigured(profile map[string]any) bool {
	if profile == nil {
		return false
	}
	name := strings.TrimSpace(stringOr(profile["name"], ""))
	if name == "" || strings.EqualFold(name, "Your Name") {
		return false
	}
	edu, ok := profile["education"].(map[string]any)
	if !ok {
		return false
	}
	college := strings.TrimSpace(stringOr(edu["college"], ""))
	degree := strings.TrimSpace(stringOr(edu["degree"], ""))
	branch := strings.TrimSpace(stringOr(edu["branch"], ""))
	gradYear := intFromAny(edu["graduation_year"])
	if college == "" || strings.EqualFold(college, "Your College") {
		return false
	}
	if degree == "" || branch == "" || gradYear < 1950 || gradYear > 2100 {
		return false
	}
	return true
}

func computeMissingProfileFields(profile map[string]any) []string {
	if profile == nil {
		return []string{
			"name", "email", "phone", "location", "linkedin", "github",
			"education.college", "education.degree", "education.branch", "education.branch_code",
			"education.cgpa", "education.graduation_year", "education.tenth_percentage",
			"education.twelfth_percentage", "education.active_backlogs",
			"preferences.target_roles", "preferences.preferred_locations", "preferences.job_types",
		}
	}

	var missing []string
	checkStr := func(path string, val any, placeholder string) {
		s := strings.TrimSpace(stringOr(val, ""))
		if s == "" || (placeholder != "" && strings.EqualFold(s, placeholder)) || strings.Contains(s, "your-handle") || strings.EqualFold(s, "City, Country") {
			missing = append(missing, path)
		}
	}

	checkStr("name", profile["name"], "Your Name")
	checkStr("email", profile["email"], "you@example.com")
	checkStr("phone", profile["phone"], "")
	checkStr("location", profile["location"], "")
	checkStr("linkedin", profile["linkedin"], "")
	checkStr("github", profile["github"], "")

	edu, _ := profile["education"].(map[string]any)
	if edu == nil {
		edu = map[string]any{}
	}
	checkStr("education.college", edu["college"], "Your College")
	checkStr("education.degree", edu["degree"], "")
	checkStr("education.branch", edu["branch"], "")
	checkStr("education.branch_code", edu["branch_code"], "")
	if floatFromAny(edu["cgpa"]) <= 0 {
		missing = append(missing, "education.cgpa")
	}
	if yr := intFromAny(edu["graduation_year"]); yr < 1950 || yr > 2100 {
		missing = append(missing, "education.graduation_year")
	}
	if floatFromAny(edu["tenth_percentage"]) <= 0 {
		missing = append(missing, "education.tenth_percentage")
	}
	if floatFromAny(edu["twelfth_percentage"]) <= 0 {
		missing = append(missing, "education.twelfth_percentage")
	}
	if _, hasBacklogs := edu["active_backlogs"]; !hasBacklogs || edu["active_backlogs"] == nil {
		missing = append(missing, "education.active_backlogs")
	}

	prefs, _ := profile["preferences"].(map[string]any)
	if prefs == nil {
		prefs = map[string]any{}
	}
	if len(toStringSlice(prefs["target_roles"])) == 0 {
		missing = append(missing, "preferences.target_roles")
	}
	if len(toStringSlice(prefs["preferred_locations"])) == 0 {
		missing = append(missing, "preferences.preferred_locations")
	}
	if len(toStringSlice(prefs["job_types"])) == 0 {
		missing = append(missing, "preferences.job_types")
	}

	return missing
}

func mergeStringSets(a, b []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(a)+len(b))
	for _, item := range append(a, b...) {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" || seen[trimmed] {
			continue
		}
		seen[trimmed] = true
		out = append(out, trimmed)
	}
	sort.Strings(out)
	return out
}

func stringOr(v any, fallback string) string {
	if s, ok := v.(string); ok {
		return s
	}
	return fallback
}

func intFromAny(v any) int {
	switch t := v.(type) {
	case int:
		return t
	case int64:
		return int(t)
	case float64:
		return int(t)
	default:
		return 0
	}
}

func floatFromAny(v any) float64 {
	switch t := v.(type) {
	case float64:
		return t
	case int:
		return float64(t)
	case int64:
		return float64(t)
	default:
		return 0
	}
}

func toStringSlice(v any) []string {
	raw, ok := v.([]any)
	if !ok {
		if ss, ok := v.([]string); ok {
			return ss
		}
		return nil
	}
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
			out = append(out, strings.TrimSpace(s))
		}
	}
	return out
}
