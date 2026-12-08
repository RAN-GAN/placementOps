package resume

import (
	"strings"
	"testing"

	"placement-tracker/internal/models"
)

func TestEscapeTypst(t *testing.T) {
	input := `C++ #1 $100 @user *bold* _ital_ [a] <tag> ` + "`code`" + ` ~ \ "q"`
	got := EscapeTypst(input)
	for _, want := range []string{`\#1`, `\$100`, `\@user`, `\*bold\*`, `\_ital\_`, `\[a\]`, `\<tag\>`, "\\`code\\`", `\~`, `\\`, `\"q\"`} {
		if !strings.Contains(got, want) {
			t.Errorf("EscapeTypst(%q) missing %q in %q", input, want, got)
		}
	}
}

func TestGenerateFromProfile_NilReturnsDefaultTemplate(t *testing.T) {
	got := GenerateFromProfile(nil, "")
	if got != ATSClassicTemplate {
		t.Fatalf("expected ATSClassicTemplate for nil profile")
	}
}

func TestGenerateFromProfile_DeterministicOutputAndEscaping(t *testing.T) {
	profile := &models.CandidateProfile{
		Name:      "Ada Lovelace #1",
		Email:     "ada@example.com",
		Phone:     "+91 9876543210",
		Location:  "Bengaluru, India",
		GitHub:    "https://github.com/ada",
		LinkedIn:  "https://linkedin.com/in/ada",
		Portfolio: "https://ada.dev",
		Education: models.EducationProfile{
			College:        "Institute of Technology",
			Degree:         "B.Tech in CSE",
			GraduationYear: 2027,
			CGPA:           9.2,
		},
		Skills: models.SkillsProfile{
			Languages:         []string{"Go", "C++"},
			Backend:           []string{"REST APIs"},
			Databases:         []string{"PostgreSQL"},
			ToolsAndDevOps:    []string{"Docker"},
			SystemsNetworking: []string{"TCP/IP", "Concurrency"},
		},
		Projects: []models.ProjectProfile{
			{
				Title:       "Rendis [v2]",
				TechStack:   []string{"Go", "TCP"},
				Description: "Achieved ~250K ops/sec & $0 cost #fast.",
			},
		},
		Experience: []models.ExperienceProfile{
			{
				Role:        "SWE Intern",
				Company:     "Acme Corp",
				Duration:    "May 2026 - Jul 2026",
				Description: "- Built APIs handling 10K req/s\n- Cut P99 by 40%",
			},
		},
	}

	cv := "## Achievements\n- Ranked #1 in hackathon\n- Disclosed 2 vulnerabilities\n"
	out := GenerateFromProfile(profile, cv)

	checks := []string{
		`font: "New Computer Modern"`,
		`ADA LOVELACE \#1`,
		`ada\@example.com`,
		`#section("Education")`,
		`#section("Projects")`,
		`Rendis \[v2\]`,
		`\~250K ops/sec & \$0 cost \#fast.`,
		`#section("Experience")`,
		`#section("Skills")`,
		`[*Systems*], [TCP/IP, Concurrency]`,
		`#section("Achievements")`,
		`Ranked \#1 in hackathon`,
	}
	for _, want := range checks {
		if !strings.Contains(out, want) {
			t.Errorf("expected generated Typst to contain %q\nOutput:\n%s", want, out)
		}
	}
}
