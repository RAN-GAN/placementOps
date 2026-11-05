package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	tea "github.com/charmbracelet/bubbletea"

	"placement-tracker/internal/db"
	"placement-tracker/internal/models"
	"placement-tracker/internal/server"
	"placement-tracker/internal/tui"
)

func findProjectRoot() string {
	// Look from current working directory upwards for profile.json or go.mod
	dir, err := os.Getwd()
	if err != nil {
		return "."
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "profile.json")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	cwd, _ := os.Getwd()
	return cwd
}

func printUsage() {
	fmt.Println(`🎯 Placement Tracker CLI

Usage:
  placement <command> [arguments]

Commands:
  tui                  Launch interactive Bubble Tea terminal user interface
  web                  Launch embedded React web dashboard server
  record               Record a placement notice (JSON from flag, file, or stdin)
  list                 Print placement drives table in terminal
  status               Update application status (e.g., status 1 Applied)
  notes                Update application notes (e.g., notes 1 "Cleared round 1")
  get                  View full details of a placement (e.g., get 1)
  sync                 Re-sync applications.md and reports from SQLite database
  profile              Display candidate profile summary
  help                 Show help information

Flags for 'web':
  --port <port>        Port to serve on (default: 8080)
  --host <host>        Host to bind on (default: 127.0.0.1)

Flags for 'record':
  --json <json-str>    JSON string with placement details (use '-' for stdin)
  --json-file <path>   Path to JSON file with placement details
  --source <source>    Source identifier (default: "agent")

Flags for 'list':
  --status <status>    Filter by status (Eligible, Applied, OA Scheduled, Interview, Offer, Rejected)
  --search <query>     Search by company, role, or skill`)
}

func main() {
	if len(os.Args) < 2 {
		printUsage()
		os.Exit(0)
	}

	command := os.Args[1]
	args := os.Args[2:]

	rootDir := findProjectRoot()
	dbPath := filepath.Join(rootDir, "placements.db")
	profilePath := filepath.Join(rootDir, "profile.json")

	database, err := db.Open(dbPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error opening database (%s): %v\n", dbPath, err)
		os.Exit(1)
	}
	defer database.Close()

	repo := db.NewRepository(database, rootDir)

	switch command {
	case "tui":
		m := tui.NewModel(repo)
		p := tea.NewProgram(m, tea.WithAltScreen())
		if _, err := p.Run(); err != nil {
			fmt.Fprintf(os.Stderr, "Error running TUI: %v\n", err)
			os.Exit(1)
		}

	case "web":
		fs := flag.NewFlagSet("web", flag.ExitOnError)
		port := fs.Int("port", 8080, "Port to serve on")
		host := fs.String("host", "127.0.0.1", "Host to bind on")
		_ = fs.Parse(args)

		srv := server.NewServer(repo, profilePath, *host, *port)
		if err := srv.Start(); err != nil {
			fmt.Fprintf(os.Stderr, "Server error: %v\n", err)
			os.Exit(1)
		}

	case "record":
		fs := flag.NewFlagSet("record", flag.ExitOnError)
		jsonStr := fs.String("json", "", "JSON string payload")
		jsonFile := fs.String("json-file", "", "JSON file path")
		source := fs.String("source", "agent", "Source identifier")
		_ = fs.Parse(args)

		var payloadBytes []byte
		if *jsonStr == "-" {
			// Read from stdin
			data, err := io.ReadAll(os.Stdin)
			if err != nil {
				fmt.Fprintf(os.Stderr, "Error reading stdin: %v\n", err)
				os.Exit(1)
			}
			payloadBytes = data
		} else if *jsonFile != "" {
			data, err := os.ReadFile(*jsonFile)
			if err != nil {
				fmt.Fprintf(os.Stderr, "Error reading file %s: %v\n", *jsonFile, err)
				os.Exit(1)
			}
			payloadBytes = data
		} else if *jsonStr != "" {
			payloadBytes = []byte(*jsonStr)
		} else {
			fmt.Fprintf(os.Stderr, "Error: --json or --json-file must be provided\n")
			os.Exit(1)
		}

		var p models.Placement
		if err := json.Unmarshal(payloadBytes, &p); err != nil {
			fmt.Fprintf(os.Stderr, "Error parsing JSON: %v\n", err)
			os.Exit(1)
		}

		if p.CompanyName == "" || p.Role == "" {
			fmt.Fprintf(os.Stderr, "Error: company_name and role are required\n")
			os.Exit(1)
		}

		saved, err := repo.AddPlacement(&p, *source)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error recording placement: %v\n", err)
			os.Exit(1)
		}

		receipt := map[string]interface{}{
			"status":        "ok",
			"id":            saved.ID,
			"report_number": saved.ReportNumber,
			"company_name":  saved.CompanyName,
			"role":          saved.Role,
			"verdict":       saved.EligibilityVerdict,
			"match_score":   saved.MatchScore,
			"status_value":  saved.Status,
			"report_path":   saved.ReportPath,
		}
		receiptJSON, _ := json.MarshalIndent(receipt, "", "  ")
		fmt.Println(string(receiptJSON))

	case "list":
		fs := flag.NewFlagSet("list", flag.ExitOnError)
		statusFilter := fs.String("status", "All", "Filter by status")
		searchFilter := fs.String("search", "", "Search company/role")
		_ = fs.Parse(args)

		placements, err := repo.ListPlacements(*statusFilter, *searchFilter)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error listing placements: %v\n", err)
			os.Exit(1)
		}

		if len(placements) == 0 {
			fmt.Println("No placement notices found matching filter.")
			return
		}

		fmt.Printf("\n%-5s  %-20s  %-22s  %-12s  %-12s  %-6s  %-12s  %-16s\n",
			"#", "Company", "Role", "CTC", "Verdict", "Fit", "Status", "Deadline")
		fmt.Println(strings.Repeat("─", 110))

		for _, p := range placements {
			reportNumStr := fmt.Sprintf("#%03d", p.ReportNumber)
			fitStr := fmt.Sprintf("%d%%", p.MatchScore)
			deadlineStr := p.Deadline
			if len(deadlineStr) > 16 {
				deadlineStr = deadlineStr[:16]
			}
			if deadlineStr == "" {
				deadlineStr = "-"
			}

			fmt.Printf("%-5s  %-20s  %-22s  %-12s  %-12s  %-6s  %-12s  %-16s\n",
				reportNumStr,
				truncate(p.CompanyName, 20),
				truncate(p.Role, 22),
				truncate(p.CTC, 12),
				truncate(string(p.EligibilityVerdict), 12),
				fitStr,
				truncate(string(p.Status), 12),
				deadlineStr,
			)
		}
		fmt.Printf("\nTotal: %d drives listed.\n\n", len(placements))

	case "status":
		if len(args) < 2 {
			fmt.Fprintf(os.Stderr, "Usage: placement status <id> <new_status> [note]\n")
			os.Exit(1)
		}
		id, err := strconv.ParseInt(args[0], 10, 64)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Invalid id: %s\n", args[0])
			os.Exit(1)
		}
		newStatus := models.PlacementStatus(args[1])
		note := "Status updated via CLI"
		if len(args) >= 3 {
			note = strings.Join(args[2:], " ")
		}

		err = repo.UpdateStatus(id, newStatus, note, "cli")
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error updating status: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("✓ Placement #%d status updated to '%s'\n", id, newStatus)

	case "notes":
		if len(args) < 2 {
			fmt.Fprintf(os.Stderr, "Usage: placement notes <id> <note_text>\n")
			os.Exit(1)
		}
		id, err := strconv.ParseInt(args[0], 10, 64)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Invalid id: %s\n", args[0])
			os.Exit(1)
		}
		notesText := strings.Join(args[1:], " ")
		err = repo.UpdateNotes(id, notesText)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error updating notes: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("✓ Placement #%d notes updated\n", id)

	case "get":
		if len(args) < 1 {
			fmt.Fprintf(os.Stderr, "Usage: placement get <id>\n")
			os.Exit(1)
		}
		id, err := strconv.ParseInt(args[0], 10, 64)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Invalid id: %s\n", args[0])
			os.Exit(1)
		}
		p, err := repo.GetPlacement(id)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error getting placement: %v\n", err)
			os.Exit(1)
		}
		b, _ := json.MarshalIndent(p, "", "  ")
		fmt.Println(string(b))

	case "sync":
		err := repo.SyncAllToMarkdown()
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error syncing markdown files: %v\n", err)
			os.Exit(1)
		}
		fmt.Println("✓ Synchronized all placements to data/applications.md and reports/")

	case "profile":
		prof, err := models.LoadProfile(profilePath)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error loading profile: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("\n🎓 Candidate Profile: %s (%s)\n", prof.Name, prof.Email)
		fmt.Printf("   College: %s | Branch: %s (%s) | Batch: %d\n",
			prof.Education.College, prof.Education.Branch, prof.Education.BranchCode, prof.Education.GraduationYear)
		fmt.Printf("   CGPA: %.2f | 10th: %.1f%% | 12th: %.1f%% | Active Backlogs: %d\n",
			prof.Education.CGPA, prof.Education.TenthPercentage, prof.Education.TwelfthPercentage, prof.Education.ActiveBacklogs)
		fmt.Printf("   Target Roles: %s\n", strings.Join(prof.Preferences.TargetRoles, ", "))
		fmt.Printf("   Languages: %s\n", strings.Join(prof.Skills.Languages, ", "))
		fmt.Printf("   Frontend: %s\n", strings.Join(prof.Skills.Frontend, ", "))
		fmt.Printf("   Backend: %s\n", strings.Join(prof.Skills.Backend, ", "))
		fmt.Printf("   Databases: %s\n", strings.Join(prof.Skills.Databases, ", "))
		fmt.Printf("   DevOps: %s\n\n", strings.Join(prof.Skills.ToolsAndDevOps, ", "))

	case "help":
		printUsage()

	default:
		fmt.Fprintf(os.Stderr, "Unknown command '%s'. Run 'placement help' for usage.\n", command)
		os.Exit(1)
	}
}

func truncate(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen-2] + ".."
}
