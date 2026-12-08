package resume

import (
	"fmt"
	"net/url"
	"strings"

	"placement-tracker/internal/models"
)

const TemplateIDATSClassic = "ats-classic"

const typstPreamble = `#set page(
  paper: "a4",
  margin: (top: 0.28in, bottom: 0.25in, left: 0.30in, right: 0.30in),
)
#set text(
  font: "New Computer Modern",
  size: 10pt,
  fill: rgb("#000000"),
)
#set par(leading: 0.60em, spacing: 0.58em, justify: true)
#set list(spacing: 4.5pt, indent: 0pt, body-indent: 5pt)
#show link: set text(fill: rgb("#1144aa"))

#let sep = [#h(3.5pt)#text(size: 7pt, baseline: -0.5pt)[#sym.diamond.stroked]#h(3.5pt)]

#let section(title) = {
  v(8.5pt, weak: true)
  block(
    width: 100%,
    below: 5.5pt,
    inset: (bottom: 2.5pt),
    stroke: (bottom: 0.55pt + black),
  )[#text(size: 10pt, weight: "bold", tracking: 0.02em)[#upper(title)]]
}

#let entry(lhs, rhs) = block(breakable: false, below: 3.5pt)[
  #grid(
    columns: (1fr, auto),
    gutter: 8pt,
    align: (left, right),
    par(justify: false)[#lhs],
    par(justify: false)[#rhs],
  )
]

#let project(title, links, desc) = block(breakable: false, below: 6.5pt)[
  #grid(
    columns: (11pt, 1fr),
    row-gutter: 2.5pt,
    [•],
    [
      #grid(
        columns: (1fr, auto),
        gutter: 8pt,
        align: (left, right),
        par(justify: false)[*#title*],
        par(justify: false)[#links],
      )
    ],
    [],
    [#par(justify: true)[#desc]],
  )
]
`

// ATSClassicTemplate provides a clean, single-page ATS-friendly Typst resume
// styled with New Computer Modern, centered uppercase header, ruled section
// headings, right-aligned metadata, justified project descriptions, and a
// 2-column skills grid.
const ATSClassicTemplate = typstPreamble + `
#align(center)[
  #stack(
    dir: ttb,
    spacing: 4pt,
    text(size: 15.5pt, weight: "bold", tracking: 0.03em)[YOUR NAME],
    text(size: 10pt)[+91 0000000000#sep City, Country],
    text(size: 10pt)[#link("mailto:you@example.com")[you\@example.com]#sep#link("https://github.com/your-handle")[github.com/your-handle]#sep#link("https://linkedin.com/in/your-handle")[linkedin.com/in/your-handle]],
  )
]

#section("Education")
#entry(
  [*Your University / Institute*\ Degree in Computer Science and Engineering],
  [City, Country\ Expected 2026],
)
CGPA: 8.5/10

#section("Projects")
#project(
  [Project Name _(Go, PostgreSQL, React)_],
  [#link("https://github.com/your-handle/project")[GitHub]],
  [Built an end-to-end distributed system handling *10K+ req/sec* with sub-5ms P99 latency, connection pooling, and automated CI/CD.],
)

#section("Experience")
#entry([*Software Engineer Intern*\ _Company Name_], [May 2025 -- Jul 2025])
- Owned full-stack feature delivery across API, storage, and automated CI/CD deployment.
- Reduced query latency by *45%* via connection pooling and read-through caching.

#section("Skills")
#table(
  columns: (116pt, 1fr),
  stroke: none,
  inset: (x: 0pt, y: 2pt),
  align: left,
  [*Languages*], [Go, Python, TypeScript, C++, SQL],
  [*Web / Backend*], [React, Node.js, REST APIs, WebSockets],
  [*Databases*], [PostgreSQL, SQLite, Redis],
  [*Cloud / DevOps*], [Docker, Linux, GitHub Actions, Nginx],
)
`

// EscapeTypst escapes special Typst markup characters inside content blocks [...].
func EscapeTypst(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	var b strings.Builder
	b.Grow(len(s) + 16)
	for _, r := range s {
		switch r {
		case '\\':
			b.WriteString(`\\`)
		case '#':
			b.WriteString(`\#`)
		case '$':
			b.WriteString(`\$`)
		case '@':
			b.WriteString(`\@`)
		case '*':
			b.WriteString(`\*`)
		case '_':
			b.WriteString(`\_`)
		case '[':
			b.WriteString(`\[`)
		case ']':
			b.WriteString(`\]`)
		case '<':
			b.WriteString(`\<`)
		case '>':
			b.WriteString(`\>`)
		case '`':
			b.WriteString("\\`")
		case '~':
			b.WriteString(`\~`)
		case '"':
			b.WriteString(`\"`)
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

// EscapeTypstString escapes a value for use inside a Typst "..." string literal.
func EscapeTypstString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	s = strings.ReplaceAll(s, "\n", " ")
	s = strings.ReplaceAll(s, "\r", " ")
	return s
}

func formatLinkLabel(rawURL, fallback string) string {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return fallback
	}
	u, err := url.Parse(trimmed)
	if err == nil && u.Host != "" {
		host := strings.TrimPrefix(u.Host, "www.")
		path := strings.TrimRight(u.Path, "/")
		if path != "" {
			return host + path
		}
		return host
	}
	return strings.TrimPrefix(strings.TrimPrefix(trimmed, "https://"), "http://")
}

func normalizeLinkURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "http://") || strings.HasPrefix(trimmed, "https://") || strings.HasPrefix(trimmed, "mailto:") {
		return trimmed
	}
	return "https://" + trimmed
}

// GenerateFromProfile produces a deterministic, compile-ready Typst document in
// the ats-classic template from CandidateProfile and optional cv.md highlights.
func GenerateFromProfile(profile *models.CandidateProfile, cvMarkdown string) string {
	if profile == nil {
		return ATSClassicTemplate
	}

	var b strings.Builder
	b.WriteString(typstPreamble)
	b.WriteByte('\n')

	// Header
	name := strings.TrimSpace(profile.Name)
	if name == "" {
		name = "Candidate Name"
	}
	b.WriteString("#align(center)[\n  #stack(\n    dir: ttb,\n    spacing: 4pt,\n")
	fmt.Fprintf(&b, "    text(size: 15.5pt, weight: \"bold\", tracking: 0.03em)[%s],\n", EscapeTypst(strings.ToUpper(name)))

	var row1 []string
	if phone := strings.TrimSpace(profile.Phone); phone != "" {
		row1 = append(row1, EscapeTypst(phone))
	}
	if loc := strings.TrimSpace(profile.Location); loc != "" {
		row1 = append(row1, EscapeTypst(loc))
	}
	if len(row1) > 0 {
		fmt.Fprintf(&b, "    text(size: 10pt)[%s],\n", strings.Join(row1, "#sep "))
	}

	var row2 []string
	if email := strings.TrimSpace(profile.Email); email != "" {
		row2 = append(row2, fmt.Sprintf(`#link("mailto:%s")[%s]`, EscapeTypstString(email), EscapeTypst(email)))
	}
	if gh := strings.TrimSpace(profile.GitHub); gh != "" {
		href := normalizeLinkURL(gh)
		row2 = append(row2, fmt.Sprintf(`#link("%s")[%s]`, EscapeTypstString(href), EscapeTypst(formatLinkLabel(href, "GitHub"))))
	}
	if li := strings.TrimSpace(profile.LinkedIn); li != "" {
		href := normalizeLinkURL(li)
		row2 = append(row2, fmt.Sprintf(`#link("%s")[%s]`, EscapeTypstString(href), EscapeTypst(formatLinkLabel(href, "LinkedIn"))))
	}
	if pf := strings.TrimSpace(profile.Portfolio); pf != "" {
		href := normalizeLinkURL(pf)
		row2 = append(row2, fmt.Sprintf(`#link("%s")[Portfolio]`, EscapeTypstString(href)))
	}
	if len(row2) > 0 {
		fmt.Fprintf(&b, "    text(size: 10pt)[%s],\n", strings.Join(row2, "#sep"))
	}
	b.WriteString("  )\n]\n\n")

	// Education
	edu := profile.Education
	if strings.TrimSpace(edu.College) != "" || strings.TrimSpace(edu.Degree) != "" {
		b.WriteString("#section(\"Education\")\n")
		leftParts := make([]string, 0, 2)
		if strings.TrimSpace(edu.College) != "" {
			leftParts = append(leftParts, fmt.Sprintf("*%s*", EscapeTypst(strings.TrimSpace(edu.College))))
		}
		degLine := strings.TrimSpace(edu.Degree)
		if degLine == "" && strings.TrimSpace(edu.Branch) != "" {
			degLine = strings.TrimSpace(edu.Branch)
		}
		if degLine != "" {
			leftParts = append(leftParts, EscapeTypst(degLine))
		}
		rightParts := make([]string, 0, 2)
		if strings.TrimSpace(profile.Location) != "" {
			rightParts = append(rightParts, EscapeTypst(shortLocation(profile.Location)))
		}
		if edu.GraduationYear > 0 {
			rightParts = append(rightParts, fmt.Sprintf("Expected %d", edu.GraduationYear))
		}
		fmt.Fprintf(&b, "#entry(\n  [%s],\n  [%s],\n)\n",
			strings.Join(leftParts, "\\ "),
			strings.Join(rightParts, "\\ "),
		)
		if edu.CGPA > 0 {
			fmt.Fprintf(&b, "CGPA: %g/10\n", edu.CGPA)
		}
		b.WriteString("\n")
	}

	// Projects (up to 5 for clean 1-page fit)
	if len(profile.Projects) > 0 {
		b.WriteString("#section(\"Projects\")\n")
		limit := len(profile.Projects)
		if limit > 5 {
			limit = 5
		}
		for _, proj := range profile.Projects[:limit] {
			title := strings.TrimSpace(proj.Title)
			if title == "" {
				continue
			}
			titleBlock := EscapeTypst(title)
			if len(proj.TechStack) > 0 {
				escapedStack := make([]string, 0, 4)
				for _, t := range proj.TechStack {
					if tr := strings.TrimSpace(t); tr != "" {
						escapedStack = append(escapedStack, EscapeTypst(tr))
						if len(escapedStack) >= 4 {
							break
						}
					}
				}
				if len(escapedStack) > 0 && !strings.Contains(title, "(") {
					titleBlock += fmt.Sprintf(" _(%s)_", strings.Join(escapedStack, ", "))
				}
			}
			desc := EscapeTypst(strings.TrimSpace(proj.Description))
			fmt.Fprintf(&b, "#project(\n  [%s],\n  [],\n  [%s],\n)\n", titleBlock, desc)
		}
		b.WriteString("\n")
	}

	// Experience
	if len(profile.Experience) > 0 {
		b.WriteString("#section(\"Experience\")\n")
		for _, exp := range profile.Experience {
			role := strings.TrimSpace(exp.Role)
			company := strings.TrimSpace(exp.Company)
			if role == "" && company == "" {
				continue
			}
			left := fmt.Sprintf("*%s*", EscapeTypst(role))
			if company != "" {
				left += "\\ _" + EscapeTypst(company) + "_"
			}
			right := EscapeTypst(strings.TrimSpace(exp.Duration))
			fmt.Fprintf(&b, "#entry([%s], [%s])\n", left, right)
			for _, bullet := range splitExperienceBullets(exp.Description) {
				fmt.Fprintf(&b, "- %s\n", EscapeTypst(bullet))
			}
			b.WriteString("\n")
		}
	}

	// Skills 2-column table
	skillRows := collectSkillRows(profile.Skills)
	if len(skillRows) > 0 {
		b.WriteString("#section(\"Skills\")\n")
		b.WriteString("#table(\n  columns: (116pt, 1fr),\n  stroke: none,\n  inset: (x: 0pt, y: 2pt),\n  align: left,\n")
		for _, row := range skillRows {
			escaped := make([]string, 0, len(row.items))
			for _, item := range row.items {
				if tr := strings.TrimSpace(item); tr != "" {
					escaped = append(escaped, EscapeTypst(tr))
				}
			}
			if len(escaped) == 0 {
				continue
			}
			fmt.Fprintf(&b, "  [*%s*], [%s],\n", EscapeTypst(row.label), strings.Join(escaped, ", "))
		}
		b.WriteString(")\n\n")
	}

	// Achievements (from profile.Achievements or cv.md) or Certifications
	achievements := profile.Achievements
	if len(achievements) == 0 {
		achievements = extractAchievementsFromCV(cvMarkdown)
	}
	if len(achievements) > 0 {
		b.WriteString("#section(\"Achievements\")\n")
		for _, a := range achievements {
			if tr := strings.TrimSpace(a); tr != "" {
				fmt.Fprintf(&b, "- %s\n", EscapeTypst(tr))
			}
		}
		b.WriteString("\n")
	} else if len(profile.Certifications) > 0 {
		b.WriteString("#section(\"Certifications\")\n")
		limit := len(profile.Certifications)
		if limit > 5 {
			limit = 5
		}
		for _, c := range profile.Certifications[:limit] {
			if tr := strings.TrimSpace(c); tr != "" {
				fmt.Fprintf(&b, "- %s\n", EscapeTypst(tr))
			}
		}
		b.WriteString("\n")
	}

	return b.String()
}

type skillRow struct {
	label string
	items []string
}

func collectSkillRows(s models.SkillsProfile) []skillRow {
	candidates := []skillRow{
		{label: "Languages", items: s.Languages},
		{label: "Web / Backend", items: mergeSkillSlices(s.Frontend, s.Backend)},
		{label: "Databases", items: s.Databases},
		{label: "Systems", items: s.SystemsNetworking},
		{label: "Cloud / DevOps", items: s.ToolsAndDevOps},
		{label: "AI", items: s.AI},
		{label: "Security", items: s.Security},
		{label: "Core CS", items: s.CoreCS},
	}
	out := make([]skillRow, 0, len(candidates))
	for _, c := range candidates {
		if len(c.items) > 0 {
			out = append(out, c)
		}
	}
	return out
}

func mergeSkillSlices(a, b []string) []string {
	if len(a) == 0 {
		return b
	}
	if len(b) == 0 {
		return a
	}
	seen := make(map[string]bool, len(a)+len(b))
	out := make([]string, 0, len(a)+len(b))
	for _, item := range append(append([]string{}, a...), b...) {
		k := strings.ToLower(strings.TrimSpace(item))
		if k == "" || seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, strings.TrimSpace(item))
	}
	return out
}

func shortLocation(loc string) string {
	parts := strings.Split(loc, ",")
	if len(parts) >= 3 {
		return strings.TrimSpace(parts[0]) + ", " + strings.TrimSpace(parts[len(parts)-1])
	}
	return strings.TrimSpace(loc)
}

func splitExperienceBullets(desc string) []string {
	desc = strings.TrimSpace(strings.ReplaceAll(desc, "\r\n", "\n"))
	if desc == "" {
		return nil
	}
	if strings.Contains(desc, "\n") {
		var out []string
		for _, line := range strings.Split(desc, "\n") {
			line = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), "-"))
			if line != "" {
				out = append(out, line)
			}
		}
		return out
	}
	// Split multi-sentence experience summary into clean bullet points.
	rawParts := strings.Split(desc, ". ")
	out := make([]string, 0, len(rawParts))
	for _, part := range rawParts {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if !strings.HasSuffix(part, ".") {
			part += "."
		}
		out = append(out, part)
	}
	return out
}

func extractAchievementsFromCV(cvMarkdown string) []string {
	if strings.TrimSpace(cvMarkdown) == "" {
		return nil
	}
	lines := strings.Split(strings.ReplaceAll(cvMarkdown, "\r\n", "\n"), "\n")
	inAchievements := false
	var out []string
	for _, raw := range lines {
		trimmed := strings.TrimSpace(raw)
		if strings.HasPrefix(trimmed, "## ") {
			heading := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(trimmed, "## ")))
			inAchievements = heading == "achievements"
			continue
		}
		if inAchievements && strings.HasPrefix(trimmed, "- ") {
			item := strings.TrimSpace(strings.TrimPrefix(trimmed, "- "))
			if item != "" {
				out = append(out, item)
			}
		}
	}
	return out
}
