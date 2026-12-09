package main

import (
	"archive/zip"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"placement-tracker/internal/agent"
	"placement-tracker/internal/db"
	"placement-tracker/internal/models"
	"placement-tracker/internal/server"
	"placement-tracker/internal/updater"
)

func defaultDataDir() string {
	if v := strings.TrimSpace(os.Getenv("PLACEMENT_DATA_DIR")); v != "" {
		return expandHome(v)
	}
	if xdg := strings.TrimSpace(os.Getenv("XDG_DATA_HOME")); xdg != "" {
		// not the default, but respect if user explicitly wants? keep simple: only use when no project found
		_ = xdg
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ".placement-tracker"
	}
	return filepath.Join(home, ".placement-tracker")
}

func expandHome(p string) string {
	if p == "~" {
		home, _ := os.UserHomeDir()
		return home
	}
	if strings.HasPrefix(p, "~/") {
		home, _ := os.UserHomeDir()
		return filepath.Join(home, p[2:])
	}
	return p
}

func findProjectRoot() string {
	// Prefer explicit env
	if v := strings.TrimSpace(os.Getenv("PLACEMENT_DATA_DIR")); v != "" {
		return expandHome(v)
	}
	// Look from cwd upwards for known markers (backward compat for repo/local setup)
	dir, err := os.Getwd()
	if err != nil {
		return defaultDataDir()
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "placements.db")); err == nil {
			return dir
		}
		if _, err := os.Stat(filepath.Join(dir, "profile.json")); err == nil {
			return dir
		}
		if _, err := os.Stat(filepath.Join(dir, "data", "applications.md")); err == nil {
			return dir
		}
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			// repo root - use it as data dir for dev convenience
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return defaultDataDir()
}

func ensureDataLayout(root string) error {
	dirs := []string{
		root,
		filepath.Join(root, "data"),
		filepath.Join(root, "data", "uploads"),
		filepath.Join(root, "reports"),
		filepath.Join(root, "resumes"),
	}
	for _, d := range dirs {
		if err := os.MkdirAll(d, 0755); err != nil {
			return err
		}
	}
	// bootstrap canonical files if missing
	appPath := filepath.Join(root, "data", "applications.md")
	if _, err := os.Stat(appPath); os.IsNotExist(err) {
		_ = os.WriteFile(appPath, []byte("# Campus Placement Applications Tracker\n\n> Canonical human-readable table of all evaluated campus recruitment drives.\n> Total Drives: **0** | Last Updated: `-`\n\n| # | Company | Role | Tier | CTC | Verdict | Match | Status | Deadline | Apply Link | Report |\n| :---: | :--- | :--- | :---: | :--- | :---: | :---: | :---: | :--- | :---: | :---: |\n"), 0644)
	}
	logPath := filepath.Join(root, "data", "status-log.tsv")
	if _, err := os.Stat(logPath); os.IsNotExist(err) {
		_ = os.WriteFile(logPath, []byte("id\tplacement_id\tdate\tfrom\tto\tsource\tnote\n"), 0644)
	}
	return nil
}

func printUsage() {
	fmt.Println(`🎯 PLacementOps CLI

Usage:
  placement <command> [arguments]

Commands:
  web                  Launch embedded React web dashboard server
  bridge               Launch host-side agy CLI HTTP bridge server
  record               Record or update a placement notice (JSON from flag, file, or stdin)
  update               Update an existing placement by ID (JSON from flag, file, or stdin)
  list                 Print placement drives table in terminal
  status               Update application status (e.g., status 1 Applied)
  notes                Update application notes (e.g., notes 1 "Cleared round 1")
  get                  View full details of a placement (e.g., get 1)
  sync                 Re-sync applications.md and reports from SQLite database
  profile              Display candidate profile summary
  doctor               Check local setup (profile, db, data files, agy, bridge)
  export               Export data bundle (profile+db+data+reports+uploads) as zip
  import               Import data bundle zip into data dir
  self-update          Check for and install the latest release from GitHub
  version              Show current placement binary version
  help                 Show help information

Flags for 'web':
  --port <port>        Port to serve on (env: PLACEMENT_PORT, default: 8080)
  --host <host>        Host to bind on (env: PLACEMENT_HOST, default: 127.0.0.1)

Flags for 'bridge':
  --host <host>        Host to bind on (env: AGY_BRIDGE_HOST, default: 0.0.0.0)
  --port <port>        Port to serve on (env: AGY_BRIDGE_PORT, default: 8091)
  --data-dir <dir>     Workspace directory for agy (default: resolved data dir)
  --api-url <url>      PlacementOps API URL injected into agy as PLACEMENT_API_URL
  --token <token>      Bearer auth token (env: AGY_BRIDGE_TOKEN)

Flags for 'record' / 'update':
  --id <id>            Placement ID (for 'update', or passed as first positional arg)
  --json <json-str>    JSON string with placement details (use '-' for stdin)
  --json-file <path>   Path to JSON file with placement details
  --source <source>    Source identifier (default: "agent")

Flags for 'list':
  --status <status>    Filter by status (Discovered, Applied, OA Scheduled, Interview, Offer, Rejected)
  --search <query>     Search by company, role, or skill

Environment:
  PLACEMENT_DATA_DIR   Override data directory (default: project root or ~/.placement-tracker)
  PLACEMENT_HOST       Default host for 'web'
  PLACEMENT_PORT       Default port for 'web'
  PLACEMENT_API_URL        Route CLI mutations/queries through running PlacementOps HTTP API
  PLACEMENT_NO_AUTO_UPDATE Set to 1/true to disable background auto-updates in web/bridge
  PLACEMENT_UPDATE_INTERVAL Auto-update check interval (e.g. 6h, default: 6h)
  PLACEMENT_UPDATE_REPO    Override GitHub owner/repo for updates (default: RAN-GAN/placementOps)
  AGY_BRIDGE_URL           Route container agent calls through host agy bridge
  AGY_BRIDGE_TOKEN         Bearer token for host agy bridge
  AGY_BIN / AGY_PATH       Override path to agy CLI`)
}

func main() {
	updater.CleanupOldBinary("")

	if len(os.Args) < 2 {
		printUsage()
		os.Exit(0)
	}

	// support: placement --data-dir <dir> <command> ...
	args := os.Args[1:]
	if len(args) >= 2 && args[0] == "--data-dir" {
		os.Setenv("PLACEMENT_DATA_DIR", args[1])
		args = args[2:]
	}
	if len(args) == 0 {
		printUsage()
		os.Exit(0)
	}
	command := args[0]
	cmdArgs := args[1:]

	rootDir := findProjectRoot()
	dbPath := filepath.Join(rootDir, "placements.db")
	profilePath := filepath.Join(rootDir, "profile.json")

	// Commands that do not open placements.db directly.
	switch command {
	case "help":
		printUsage()
		return
	case "version", "--version", "-v":
		fmt.Printf("placement version %s\n", updater.Version)
		return
	case "self-update":
		runSelfUpdate(cmdArgs)
		return
	case "doctor":
		_ = ensureDataLayout(rootDir)
		runDoctor(rootDir, dbPath, profilePath)
		return
	case "bridge":
		if err := ensureDataLayout(rootDir); err != nil {
			fmt.Fprintf(os.Stderr, "Error preparing data directory (%s): %v\n", rootDir, err)
			os.Exit(1)
		}
		runBridge(rootDir, cmdArgs)
		return
	case "export":
		if err := ensureDataLayout(rootDir); err != nil {
			fmt.Fprintf(os.Stderr, "Error preparing data directory (%s): %v\n", rootDir, err)
			os.Exit(1)
		}
		runExport(rootDir, cmdArgs)
		return
	case "import":
		if err := ensureDataLayout(rootDir); err != nil {
			fmt.Fprintf(os.Stderr, "Error preparing data directory (%s): %v\n", rootDir, err)
			os.Exit(1)
		}
		runImport(rootDir, cmdArgs)
		return
	}

	if apiURL := remoteAPIURL(); apiURL != "" && isRemoteCapableCommand(command) {
		runRemoteCommand(newRemoteClient(apiURL), command, cmdArgs)
		return
	}

	if err := ensureDataLayout(rootDir); err != nil {
		fmt.Fprintf(os.Stderr, "Error preparing data directory (%s): %v\n", rootDir, err)
		os.Exit(1)
	}

	database, err := db.Open(dbPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error opening database (%s): %v\n", dbPath, err)
		os.Exit(1)
	}
	defer database.Close()

	repo := db.NewRepository(database, rootDir)

	switch command {

	case "web":
		defaultHost := strings.TrimSpace(os.Getenv("PLACEMENT_HOST"))
		if defaultHost == "" {
			defaultHost = "127.0.0.1"
		}
		defaultPort := 8080
		if rawPort := strings.TrimSpace(os.Getenv("PLACEMENT_PORT")); rawPort != "" {
			if p, pErr := strconv.Atoi(rawPort); pErr == nil && p > 0 {
				defaultPort = p
			}
		}
		fs := flag.NewFlagSet("web", flag.ExitOnError)
		port := fs.Int("port", defaultPort, "Port to serve on")
		host := fs.String("host", defaultHost, "Host to bind on")
		_ = fs.Parse(cmdArgs)

		srv := server.NewServer(repo, profilePath, *host, *port)
		var updateReady atomic.Bool
		updateCtx, cancelUpdate := context.WithCancel(context.Background())
		defer cancelUpdate()

		autoUpdater := updater.NewAutoUpdater(updater.AutoUpdateConfig{
			CurrentVersion:  updater.Version,
			RequireChecksum: true,
			InitialDelay:    updater.DefaultInitialDelay,
			CheckInterval:   updater.IntervalFromEnv(),
			OnLog: func(format string, args ...any) {
				fmt.Printf("[updater] "+format+"\n", args...)
			},
			OnUpdateInstalled: func(res *updater.CheckResult) {
				fmt.Printf("🔄 Update %s installed; restarting web server...\n", res.LatestVersion)
				updateReady.Store(true)
				srv.Close()
			},
		})
		go autoUpdater.RunLoop(updateCtx)

		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
		go func() {
			<-sigCh
			cancelUpdate()
			srv.Close()
			_ = database.Close()
			os.Exit(0)
		}()
		if err := srv.Start(); err != nil {
			cancelUpdate()
			fmt.Fprintf(os.Stderr, "Server error: %v\n", err)
			srv.Close()
			os.Exit(1)
		}
		cancelUpdate()
		if updateReady.Load() {
			srv.Close()
			_ = database.Close()
			if err := updater.Relaunch(updater.RestartOptions{}); err != nil {
				fmt.Fprintf(os.Stderr, "Failed to relaunch after update: %v\n", err)
				os.Exit(1)
			}
		}

	case "record":
		fs := flag.NewFlagSet("record", flag.ExitOnError)
		jsonStr := fs.String("json", "", "JSON string payload")
		jsonFile := fs.String("json-file", "", "JSON file path")
		source := fs.String("source", "agent", "Source identifier")
		_ = fs.Parse(cmdArgs)

		payloadBytes, err := readPayloadBytes(*jsonStr, *jsonFile)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}

		var p models.Placement
		if err := json.Unmarshal(payloadBytes, &p); err != nil {
			fmt.Fprintf(os.Stderr, "Error parsing JSON: %v\n", err)
			os.Exit(1)
		}

		if err := validatePlacementFields(&p, p.ID == 0); err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}

		saved, updated, err := repo.UpsertPlacement(&p, *source)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error recording placement: %v\n", err)
			os.Exit(1)
		}

		action := "created"
		if updated {
			action = "updated"
		}
		printPlacementReceipt(saved, action)

	case "update":
		fs := flag.NewFlagSet("update", flag.ExitOnError)
		idFlag := fs.Int64("id", 0, "Placement ID to update")
		jsonStr := fs.String("json", "", "JSON string payload")
		jsonFile := fs.String("json-file", "", "JSON file path")
		source := fs.String("source", "agent", "Source identifier")

		parseArgs := cmdArgs
		targetID := int64(0)
		if len(cmdArgs) > 0 && !strings.HasPrefix(cmdArgs[0], "-") {
			parsedID, parseErr := strconv.ParseInt(cmdArgs[0], 10, 64)
			if parseErr != nil {
				fmt.Fprintf(os.Stderr, "Invalid id: %s\n", cmdArgs[0])
				os.Exit(1)
			}
			targetID = parsedID
			parseArgs = cmdArgs[1:]
		}
		_ = fs.Parse(parseArgs)
		if targetID == 0 {
			targetID = *idFlag
		}

		payloadBytes, err := readPayloadBytes(*jsonStr, *jsonFile)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}

		var p models.Placement
		if err := json.Unmarshal(payloadBytes, &p); err != nil {
			fmt.Fprintf(os.Stderr, "Error parsing JSON: %v\n", err)
			os.Exit(1)
		}
		if targetID == 0 {
			targetID = p.ID
		}
		if targetID <= 0 {
			fmt.Fprintf(os.Stderr, "Usage: placement update <id> --json '<json>'\n")
			os.Exit(1)
		}
		p.ID = targetID

		if err := validatePlacementFields(&p, false); err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}

		saved, err := repo.MergeUpdatePlacement(targetID, &p, *source)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error updating placement: %v\n", err)
			os.Exit(1)
		}
		printPlacementReceipt(saved, "updated")

	case "list":
		fs := flag.NewFlagSet("list", flag.ExitOnError)
		statusFilter := fs.String("status", "All", "Filter by status")
		searchFilter := fs.String("search", "", "Search company/role")
		_ = fs.Parse(cmdArgs)

		placements, err := repo.ListPlacements(*statusFilter, *searchFilter)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error listing placements: %v\n", err)
			os.Exit(1)
		}

		if len(placements) == 0 {
			fmt.Println("No placement notices found matching filter.")
			return
		}
		printPlacementsTable(placements)

	case "status":
		if len(cmdArgs) < 2 {
			fmt.Fprintf(os.Stderr, "Usage: placement status <id> <new_status> [note]\n")
			os.Exit(1)
		}
		id, err := strconv.ParseInt(cmdArgs[0], 10, 64)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Invalid id: %s\n", cmdArgs[0])
			os.Exit(1)
		}
		newStatus := models.PlacementStatus(cmdArgs[1])
		if err := validateStatus(newStatus); err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		note := "Status updated via CLI"
		if len(cmdArgs) >= 3 {
			note = strings.Join(cmdArgs[2:], " ")
		}

		err = repo.UpdateStatus(id, newStatus, note, "cli")
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error updating status: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("✓ Placement #%d status updated to '%s'\n", id, newStatus)

	case "notes":
		if len(cmdArgs) < 2 {
			fmt.Fprintf(os.Stderr, "Usage: placement notes <id> <note_text>\n")
			os.Exit(1)
		}
		id, err := strconv.ParseInt(cmdArgs[0], 10, 64)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Invalid id: %s\n", cmdArgs[0])
			os.Exit(1)
		}
		notesText := strings.Join(cmdArgs[1:], " ")
		err = repo.UpdateNotes(id, notesText)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error updating notes: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("✓ Placement #%d notes updated\n", id)

	case "get":
		if len(cmdArgs) < 1 {
			fmt.Fprintf(os.Stderr, "Usage: placement get <id>\n")
			os.Exit(1)
		}
		id, err := strconv.ParseInt(cmdArgs[0], 10, 64)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Invalid id: %s\n", cmdArgs[0])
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
		fs := flag.NewFlagSet("sync", flag.ExitOnError)
		check := fs.Bool("check", false, "Check if markdown is in sync (no writes)")
		_ = fs.Parse(cmdArgs)
		if *check {
			if err := repo.SyncCheck(); err != nil {
				fmt.Fprintln(os.Stderr, err.Error())
				os.Exit(1)
			}
			fmt.Println("✓ applications.md is in sync with database")
			return
		}
		err := repo.SyncAllToMarkdown()
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error syncing markdown files: %v\n", err)
			os.Exit(1)
		}
		fmt.Println("✓ Synchronized all placements to data/applications.md and reports/")

	case "profile":
		prof, err := models.LoadProfile(profilePath)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error loading profile (%s): %v\n", profilePath, err)
			fmt.Fprintf(os.Stderr, "Tip: copy profile.example.json to profile.json and fill your details.\n")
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

func readPayloadBytes(jsonStr, jsonFile string) ([]byte, error) {
	if jsonStr == "-" {
		data, err := io.ReadAll(os.Stdin)
		if err != nil {
			return nil, fmt.Errorf("reading stdin: %w", err)
		}
		return data, nil
	}
	if jsonFile != "" {
		data, err := os.ReadFile(jsonFile)
		if err != nil {
			return nil, fmt.Errorf("reading file %s: %w", jsonFile, err)
		}
		return data, nil
	}
	if jsonStr != "" {
		return []byte(jsonStr), nil
	}
	return nil, fmt.Errorf("--json or --json-file must be provided")
}

func printPlacementReceipt(saved *models.Placement, action string) {
	receipt := map[string]interface{}{
		"status":        "ok",
		"action":        action,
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
}

func validatePlacementFields(p *models.Placement, requireIdentity bool) error {
	if requireIdentity && (strings.TrimSpace(p.CompanyName) == "" || strings.TrimSpace(p.Role) == "") {
		return fmt.Errorf("company_name and role are required")
	}
	if p.MatchScore < 0 || p.MatchScore > 100 {
		return fmt.Errorf("match_score must be between 0 and 100")
	}
	if p.MinCGPA < 0 || p.MinCGPA > 10 {
		return fmt.Errorf("min_cgpa must be between 0 and 10")
	}
	if p.MinTenthPercentage < 0 || p.MinTenthPercentage > 100 {
		return fmt.Errorf("min_tenth_percentage must be between 0 and 100")
	}
	if p.MinTwelfthPercentage < 0 || p.MinTwelfthPercentage > 100 {
		return fmt.Errorf("min_twelfth_percentage must be between 0 and 100")
	}
	if p.MaxActiveBacklogs != nil && *p.MaxActiveBacklogs < 0 {
		return fmt.Errorf("max_active_backlogs cannot be negative")
	}
	if p.Status != "" {
		if err := validateStatus(p.Status); err != nil {
			return err
		}
	}
	if p.EligibilityVerdict != "" {
		switch p.EligibilityVerdict {
		case models.VerdictEligible, models.VerdictBorderline, models.VerdictIneligible:
		default:
			return fmt.Errorf("invalid eligibility_verdict %q (use ELIGIBLE, BORDERLINE, INELIGIBLE)", p.EligibilityVerdict)
		}
	}
	return nil
}

func validateStatus(s models.PlacementStatus) error {
	for _, v := range models.ValidStatuses {
		if v == s {
			return nil
		}
	}
	return fmt.Errorf("invalid status %q (use: Discovered, Applied, OA Scheduled, Interview, Offer, Rejected)", s)
}

func runDoctor(rootDir, dbPath, profilePath string) {
	fmt.Println("PLacementOps doctor")
	fmt.Println("========================")
	fmt.Printf("Version : %s\n", updater.Version)
	fmt.Printf("Data dir: %s\n", rootDir)

	check := func(name string, ok bool, detail string) {
		mark := "✓"
		if !ok {
			mark = "✗"
		}
		fmt.Printf("[%s] %s: %s\n", mark, name, detail)
	}

	_, err := os.Stat(profilePath)
	check("profile.json", err == nil, profilePath)
	_, err = os.Stat(dbPath)
	check("placements.db", err == nil, dbPath)
	_, err = os.Stat(filepath.Join(rootDir, "data", "applications.md"))
	check("data/applications.md", err == nil, filepath.Join(rootDir, "data", "applications.md"))
	_, err = os.Stat(filepath.Join(rootDir, "data", "status-log.tsv"))
	check("data/status-log.tsv", err == nil, filepath.Join(rootDir, "data", "status-log.tsv"))
	_, err = os.Stat(filepath.Join(rootDir, "reports"))
	check("reports/", err == nil, filepath.Join(rootDir, "reports"))
	_, err = os.Stat(filepath.Join(rootDir, "data", "uploads"))
	check("data/uploads/", err == nil, filepath.Join(rootDir, "data", "uploads"))
	_, err = os.Stat(filepath.Join(rootDir, "resumes"))
	check("resumes/", err == nil, filepath.Join(rootDir, "resumes"))

	// Remote API & bridge checks
	if apiURL := remoteAPIURL(); apiURL != "" {
		err := newRemoteClient(apiURL).Health()
		detail := apiURL
		if err != nil {
			detail = fmt.Sprintf("%s (%v)", apiURL, err)
		}
		check("PLACEMENT_API_URL", err == nil, detail)
	}
	if bridge := strings.TrimSpace(os.Getenv("AGY_BRIDGE_URL")); bridge != "" {
		st, err := agent.CheckBridgeStatus(context.Background())
		detail := fmt.Sprintf("%s (mode=%s, warm=%v)", bridge, st.Mode, st.Warm)
		if err != nil || !st.Available {
			errMsg := st.Error
			if errMsg == "" && err != nil {
				errMsg = err.Error()
			}
			detail = fmt.Sprintf("%s (%s)", bridge, errMsg)
		}
		check("AGY_BRIDGE_URL", err == nil && st.Available, detail)
	}

	// agy check
	if path, err := agent.FindBinary(); err == nil {
		check("agy", true, path)
	} else {
		check("agy", false, "not found in PATH (optional; set AGY_BIN/AGY_PATH or AGY_BRIDGE_URL)")
	}

	fmt.Println()
	fmt.Println("If profile.json is missing: cp profile.example.json profile.json")
}

func printPlacementsTable(placements []models.Placement) {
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
}

func runBridge(defaultDataDir string, cmdArgs []string) {
	defaultHost := strings.TrimSpace(os.Getenv("AGY_BRIDGE_HOST"))
	if defaultHost == "" {
		defaultHost = "0.0.0.0"
	}
	defaultPort := 8091
	if rawPort := strings.TrimSpace(os.Getenv("AGY_BRIDGE_PORT")); rawPort != "" {
		if p, err := strconv.Atoi(rawPort); err == nil && p > 0 {
			defaultPort = p
		}
	}
	defaultAPIURL := remoteAPIURL()
	if defaultAPIURL == "" {
		webPort := strings.TrimSpace(os.Getenv("PLACEMENT_PORT"))
		if webPort == "" {
			webPort = "8080"
		}
		defaultAPIURL = "http://127.0.0.1:" + webPort
	}
	defaultToken := strings.TrimSpace(os.Getenv("AGY_BRIDGE_TOKEN"))

	fs := flag.NewFlagSet("bridge", flag.ExitOnError)
	host := fs.String("host", defaultHost, "Host to bind on")
	port := fs.Int("port", defaultPort, "Port to listen on")
	dataDir := fs.String("data-dir", defaultDataDir, "Workspace directory for agy")
	apiURL := fs.String("api-url", defaultAPIURL, "PlacementOps API URL injected into agy")
	token := fs.String("token", defaultToken, "Bearer token required on /status, /turn, /cancel")
	_ = fs.Parse(cmdArgs)

	resolvedDir := expandHome(strings.TrimSpace(*dataDir))
	if resolvedDir == "" {
		resolvedDir = defaultDataDir
	}
	if err := ensureDataLayout(resolvedDir); err != nil {
		fmt.Fprintf(os.Stderr, "Error preparing bridge data dir (%s): %v\n", resolvedDir, err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var updateReady atomic.Bool
	updateCtx, cancelUpdate := context.WithCancel(context.Background())
	defer cancelUpdate()

	autoUpdater := updater.NewAutoUpdater(updater.AutoUpdateConfig{
		CurrentVersion:  updater.Version,
		RequireChecksum: true,
		InitialDelay:    updater.DefaultInitialDelay,
		CheckInterval:   updater.IntervalFromEnv(),
		OnLog: func(format string, args ...any) {
			fmt.Printf("[updater] "+format+"\n", args...)
		},
		OnUpdateInstalled: func(res *updater.CheckResult) {
			fmt.Printf("🔄 Update %s installed; restarting bridge...\n", res.LatestVersion)
			updateReady.Store(true)
			stop()
		},
	})
	go autoUpdater.RunLoop(updateCtx)

	fmt.Printf("🌉 PlacementOps agy bridge listening on http://%s:%d\n", *host, *port)
	fmt.Printf("   Data dir: %s | API URL: %s\n", resolvedDir, *apiURL)
	if *token == "" {
		fmt.Println("   Warning: AGY_BRIDGE_TOKEN is empty; bridge endpoints are unauthenticated")
	}

	if err := agent.StartBridgeServer(ctx, agent.BridgeConfig{
		Host:    *host,
		Port:    *port,
		DataDir: resolvedDir,
		APIURL:  *apiURL,
		Token:   *token,
	}); err != nil {
		cancelUpdate()
		fmt.Fprintf(os.Stderr, "Bridge error: %v\n", err)
		os.Exit(1)
	}
	cancelUpdate()
	if updateReady.Load() {
		if err := updater.Relaunch(updater.RestartOptions{}); err != nil {
			fmt.Fprintf(os.Stderr, "Failed to relaunch after update: %v\n", err)
			os.Exit(1)
		}
	}
}

func runSelfUpdate(cmdArgs []string) {
	fs := flag.NewFlagSet("self-update", flag.ExitOnError)
	checkOnly := fs.Bool("check", false, "Only check for updates without installing")
	force := fs.Bool("force", false, "Allow updating even when running a dev build")
	prerelease := fs.Bool("prerelease", false, "Include prerelease versions")
	_ = fs.Parse(cmdArgs)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	if *checkOnly {
		checker := updater.NewChecker(updater.CheckerConfig{
			IncludePrerelease: *prerelease,
			AllowDev:          *force,
		})
		checkRes, err := checker.Check(ctx, updater.Version)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Update check failed: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("Current version: %s\n", checkRes.CurrentVersion)
		fmt.Printf("Latest release : %s\n", checkRes.LatestVersion)
		if checkRes.UpdateAvailable {
			fmt.Println("Status         : update available")
		} else if checkRes.IsDevBuild {
			fmt.Println("Status         : dev build (pass --force to replace with release)")
		} else {
			fmt.Println("Status         : up to date")
		}
		return
	}

	au := updater.NewAutoUpdater(updater.AutoUpdateConfig{
		CurrentVersion:    updater.Version,
		IncludePrerelease: *prerelease,
		AllowDev:          *force,
		RequireChecksum:   true,
	})
	res, err := au.CheckAndInstall(ctx)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Self-update failed: %v\n", err)
		os.Exit(1)
	}
	if res != nil && res.Installed {
		fmt.Printf("✓ Updated placement %s -> %s (user data untouched)\n", res.Check.CurrentVersion, res.Check.LatestVersion)
		return
	}
	if res != nil && res.Check != nil && res.Check.IsDevBuild {
		fmt.Printf("Running dev build (%s); pass --force to replace with %s\n", res.Check.CurrentVersion, res.Check.LatestVersion)
		return
	}
	if res != nil && res.Skipped != "" {
		fmt.Printf("Skipped: %s\n", res.Skipped)
		return
	}
	fmt.Printf("✓ Already up to date (%s)\n", updater.Version)
}

func isRemoteCapableCommand(command string) bool {
	switch command {
	case "record", "update", "list", "get", "status", "notes", "sync":
		return true
	default:
		return false
	}
}

func runRemoteCommand(client *remoteClient, command string, cmdArgs []string) {
	switch command {
	case "record":
		fs := flag.NewFlagSet("record", flag.ExitOnError)
		jsonStr := fs.String("json", "", "JSON string payload")
		jsonFile := fs.String("json-file", "", "JSON file path")
		source := fs.String("source", "agent", "Source identifier")
		_ = fs.Parse(cmdArgs)

		payloadBytes, err := readPayloadBytes(*jsonStr, *jsonFile)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		var p models.Placement
		if err := json.Unmarshal(payloadBytes, &p); err != nil {
			fmt.Fprintf(os.Stderr, "Error parsing JSON: %v\n", err)
			os.Exit(1)
		}
		if err := validatePlacementFields(&p, p.ID == 0); err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		saved, updated, err := client.Record(&p, *source)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error recording placement: %v\n", err)
			os.Exit(1)
		}
		action := "created"
		if updated {
			action = "updated"
		}
		printPlacementReceipt(saved, action)

	case "update":
		fs := flag.NewFlagSet("update", flag.ExitOnError)
		idFlag := fs.Int64("id", 0, "Placement ID to update")
		jsonStr := fs.String("json", "", "JSON string payload")
		jsonFile := fs.String("json-file", "", "JSON file path")
		source := fs.String("source", "agent", "Source identifier")

		parseArgs := cmdArgs
		targetID := int64(0)
		if len(cmdArgs) > 0 && !strings.HasPrefix(cmdArgs[0], "-") {
			parsedID, parseErr := strconv.ParseInt(cmdArgs[0], 10, 64)
			if parseErr != nil {
				fmt.Fprintf(os.Stderr, "Invalid id: %s\n", cmdArgs[0])
				os.Exit(1)
			}
			targetID = parsedID
			parseArgs = cmdArgs[1:]
		}
		_ = fs.Parse(parseArgs)
		if targetID == 0 {
			targetID = *idFlag
		}

		payloadBytes, err := readPayloadBytes(*jsonStr, *jsonFile)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		var p models.Placement
		if err := json.Unmarshal(payloadBytes, &p); err != nil {
			fmt.Fprintf(os.Stderr, "Error parsing JSON: %v\n", err)
			os.Exit(1)
		}
		if targetID == 0 {
			targetID = p.ID
		}
		if targetID <= 0 {
			fmt.Fprintf(os.Stderr, "Usage: placement update <id> --json '<json>'\n")
			os.Exit(1)
		}
		p.ID = targetID
		if err := validatePlacementFields(&p, false); err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		saved, _, err := client.Record(&p, *source)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error updating placement: %v\n", err)
			os.Exit(1)
		}
		printPlacementReceipt(saved, "updated")

	case "list":
		fs := flag.NewFlagSet("list", flag.ExitOnError)
		statusFilter := fs.String("status", "All", "Filter by status")
		searchFilter := fs.String("search", "", "Search company/role")
		_ = fs.Parse(cmdArgs)

		placements, err := client.List(*statusFilter, *searchFilter)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error listing placements: %v\n", err)
			os.Exit(1)
		}
		printPlacementsTable(placements)

	case "get":
		if len(cmdArgs) < 1 {
			fmt.Fprintf(os.Stderr, "Usage: placement get <id>\n")
			os.Exit(1)
		}
		id, err := strconv.ParseInt(cmdArgs[0], 10, 64)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Invalid id: %s\n", cmdArgs[0])
			os.Exit(1)
		}
		p, err := client.Get(id)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error getting placement: %v\n", err)
			os.Exit(1)
		}
		b, _ := json.MarshalIndent(p, "", "  ")
		fmt.Println(string(b))

	case "status":
		if len(cmdArgs) < 2 {
			fmt.Fprintf(os.Stderr, "Usage: placement status <id> <new_status> [note]\n")
			os.Exit(1)
		}
		id, err := strconv.ParseInt(cmdArgs[0], 10, 64)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Invalid id: %s\n", cmdArgs[0])
			os.Exit(1)
		}
		newStatus := models.PlacementStatus(cmdArgs[1])
		if err := validateStatus(newStatus); err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		note := "Status updated via CLI"
		if len(cmdArgs) >= 3 {
			note = strings.Join(cmdArgs[2:], " ")
		}
		if err := client.UpdateStatus(id, newStatus, note); err != nil {
			fmt.Fprintf(os.Stderr, "Error updating status: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("✓ Placement #%d status updated to '%s'\n", id, newStatus)

	case "notes":
		if len(cmdArgs) < 2 {
			fmt.Fprintf(os.Stderr, "Usage: placement notes <id> <note_text>\n")
			os.Exit(1)
		}
		id, err := strconv.ParseInt(cmdArgs[0], 10, 64)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Invalid id: %s\n", cmdArgs[0])
			os.Exit(1)
		}
		notesText := strings.Join(cmdArgs[1:], " ")
		if err := client.UpdateNotes(id, notesText); err != nil {
			fmt.Fprintf(os.Stderr, "Error updating notes: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("✓ Placement #%d notes updated\n", id)

	case "sync":
		fs := flag.NewFlagSet("sync", flag.ExitOnError)
		check := fs.Bool("check", false, "Check if markdown is in sync (no writes)")
		_ = fs.Parse(cmdArgs)
		if err := client.Sync(*check); err != nil {
			fmt.Fprintln(os.Stderr, err.Error())
			os.Exit(1)
		}
		if *check {
			fmt.Println("✓ applications.md is in sync with database")
		} else {
			fmt.Println("✓ Synchronized all placements to data/applications.md and reports/")
		}
	}
}

func runExport(rootDir string, args []string) {
	fs := flag.NewFlagSet("export", flag.ExitOnError)
	out := fs.String("out", "", "Output zip path (default: ./placement-export-<timestamp>.zip)")
	_ = fs.Parse(args)

	outPath := *out
	if outPath == "" {
		outPath = fmt.Sprintf("placement-export-%s.zip", time.Now().Format("20060102-150405"))
	}
	if err := exportBundle(rootDir, outPath); err != nil {
		fmt.Fprintf(os.Stderr, "Export failed: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("✓ Exported to %s\n", outPath)
}

func exportBundle(rootDir, outPath string) error {
	f, err := os.Create(outPath)
	if err != nil {
		return err
	}
	defer f.Close()
	zw := zip.NewWriter(f)
	defer zw.Close()

	// include these paths if they exist
	paths := []string{
		"profile.json",
		"placements.db",
		"placements.db-shm",
		"placements.db-wal",
		"data/applications.md",
		"data/status-log.tsv",
	}
	// include reports and uploads
	_ = filepath.Walk(filepath.Join(rootDir, "reports"), func(path string, info os.FileInfo, err error) error {
		if err != nil || info == nil || info.IsDir() {
			return nil
		}
		rel, _ := filepath.Rel(rootDir, path)
		paths = append(paths, rel)
		return nil
	})
	_ = filepath.Walk(filepath.Join(rootDir, "data", "uploads"), func(path string, info os.FileInfo, err error) error {
		if err != nil || info == nil || info.IsDir() {
			return nil
		}
		rel, _ := filepath.Rel(rootDir, path)
		paths = append(paths, rel)
		return nil
	})
	_ = filepath.Walk(filepath.Join(rootDir, "resumes"), func(path string, info os.FileInfo, err error) error {
		if err != nil || info == nil || info.IsDir() {
			return nil
		}
		rel, _ := filepath.Rel(rootDir, path)
		paths = append(paths, rel)
		return nil
	})

	seen := map[string]bool{}
	for _, rel := range paths {
		rel = filepath.ToSlash(rel)
		if seen[rel] {
			continue
		}
		seen[rel] = true
		abs := filepath.Join(rootDir, filepath.FromSlash(rel))
		info, err := os.Stat(abs)
		if err != nil || info.IsDir() {
			continue
		}
		if err := addFileToZip(zw, abs, rel); err != nil {
			return err
		}
	}
	return nil
}

func addFileToZip(zw *zip.Writer, absPath, rel string) error {
	in, err := os.Open(absPath)
	if err != nil {
		return err
	}
	defer in.Close()
	w, err := zw.Create(rel)
	if err != nil {
		return err
	}
	_, err = io.Copy(w, in)
	return err
}

func runImport(rootDir string, args []string) {
	fs := flag.NewFlagSet("import", flag.ExitOnError)
	in := fs.String("in", "", "Input zip path")
	_ = fs.Parse(args)
	if *in == "" {
		fmt.Fprintln(os.Stderr, "Usage: placement import --in <bundle.zip>")
		os.Exit(1)
	}
	if err := importBundle(rootDir, *in); err != nil {
		fmt.Fprintf(os.Stderr, "Import failed: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("✓ Imported into %s\n", rootDir)
}

func importBundle(rootDir, inPath string) error {
	zr, err := zip.OpenReader(inPath)
	if err != nil {
		return err
	}
	defer zr.Close()
	for _, f := range zr.File {
		clean := filepath.Clean(filepath.FromSlash(f.Name))
		if strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
			return fmt.Errorf("unsafe path in archive: %s", f.Name)
		}
		dest := filepath.Join(rootDir, clean)
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(dest, 0755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(dest), 0755); err != nil {
			return err
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.Create(dest)
		if err != nil {
			rc.Close()
			return err
		}
		if _, err := io.Copy(out, rc); err != nil {
			out.Close()
			rc.Close()
			return err
		}
		out.Close()
		rc.Close()
	}
	return nil
}

func truncate(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen-2] + ".."
}
