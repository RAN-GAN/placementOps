# PlacementOps

Local-first campus placement workspace. Combines a Go server, embedded React + Typst WASM dashboard, SQLite index, canonical Markdown/TSV files, Docker-isolated **Coding Lab**, voice **Mock Interviews**, **Soft Skills Studio**, persistent **Working Memory**, optional **Prep Hub**, and the Antigravity (`agy`) CLI.

## Install

### One-Command Native Install (Recommended)

Downloads the SHA256-verified native `placement` binary from GitHub Releases, installs `agy` if missing, selects the first available port (`80`, `8080`, or `1708`) and saves it to `config.json`, registers an always-on background service, and creates a desktop shortcut. No Docker, Go, or Node.js required.

**Linux / macOS:**

```bash
curl -fsSL https://raw.githubusercontent.com/RAN-GAN/placementOps/master/scripts/install.sh | bash
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/RAN-GAN/placementOps/master/scripts/install.ps1 | iex
```

If you already cloned the repo, run `./scripts/install.sh` (or `make install`) / `.\scripts\install.ps1` from the repo root instead.

Data is stored in `~/placementOps` (`%USERPROFILE%\placementOps` on Windows; override with `PLACEMENT_DATA_DIR`).

Open `http://placement.localhost` (or `:8080` / `:1708` if port `80` was busy) or use the **PlacementOps** desktop/app shortcut. The installer opens this URL automatically once the service is ready.

Background service status:

```bash
systemctl --user status placementops.service   # Linux
launchctl list | grep placementops           # macOS
Get-ScheduledTask -TaskName PlacementOps     # Windows
```

<details>
<summary>Migrating existing data into ~/placementOps</summary>

```bash
./placement export --out backup.zip
placement --data-dir ~/placementOps import --in backup.zip
```

</details>

### From Source

Requires **Go 1.26+** (and **Node.js 22+** only if you modify `web/`; prebuilt frontend assets are committed under `internal/server/dist`). `agy` CLI and `pdftotext` (`poppler-utils`) are optional for AI features and PDF text extraction.

```bash
git clone https://github.com/RAN-GAN/placementOps.git
cd placementOps

make build-cli       # uses committed frontend assets (or `make build` to rebuild web/)
./placement doctor   # check profile, db, and agy
./placement web --port 8080
```

Open `http://127.0.0.1:8080`.

## User Guide

### 1. First-Time Setup (`profile.json`)

Opening the app without a complete `profile.json` takes you to the **Setup** page:

1. Upload an existing resume (PDF, DOCX, Markdown, or TXT) or skip to enter details manually.
2. When uploaded, `agy` extracts your education, skills, projects, and experience into the form without guessing missing numbers.
3. Fill in any remaining eligibility fields (degree, branch, CGPA, 10th/12th %, active/history backlogs, graduation year) and save.

To update your profile later, click your profile card in the bottom-left sidebar (or `Ctrl/Cmd+K` -> **Edit profile**). Saves write `profile.json` atomically and keep the previous copy at `profile.json.bak`.

From the CLI, you can also copy `profile.example.json` to `profile.json` and check it with `./placement profile`.

### 2. Adding and Evaluating Drives

Click **Add drive** (or press `n`):

- **AI ingestion**: Paste a WhatsApp/Telegram/email notice or drop PDFs/DOCX/screenshots, then click **Evaluate with agy**. The **Ask Pops** drawer streams the evaluation, checks eligibility against `profile.json`, scores skill match, writes a report under `reports/NNN-*.md`, and saves or updates the drive.
- **Manual**: Enter fields directly. Pasting notice text auto-fills inferred tier, matching skills, and eligibility preview, and checks for duplicate drives.
- **Terminal**: Run `agy` in the repo (or `placement-data`) and type `/placement <notice>`.

### 3. Pipeline, Table, and Drive Details

- **Pipeline (`g p`)**: Drag cards across `Discovered`, `Applied`, `Assessment` (`OA Scheduled`), `Interview`, `Offer`, and `Closed` (`Rejected`), or filter by eligibility verdict.
- **Table (`g b`)**: Sort by deadline, fit, package, or company, filter by stage/verdict, update status inline, or delete drives.
- **Drive Drawer**: Click any drive to read its `reports/NNN-*.md` evaluation, edit deadlines/OA/interview/follow-up dates, log contacts and round notes, view status history, re-verify eligibility after profile edits (**Ask Pops**), or generate a tailored resume PDF.
- **Insights (`g i`)**: Funnel conversion rates, offer stats, and matched vs. missing skills across tracked drives.

### 4. Resume Editor and Per-Drive Tailored PDFs

Open **Resume Editor (`g r`)**:

- Create a new Typst (`.typ`) resume, paste source, or import from your uploaded resume + `profile.json` + `cv.md` into the single-page `ats-classic` template.
- Edit in the split pane with live in-browser **Typst WASM** preview and **Download PDF** export (no local Typst binary needed).
- Use the **Resume Assistant** panel on the right to request edits (tighten to 1 page, rewrite bullets, tailor for a drive) and apply or revert diffs in one click.
- From any **Drive Drawer**, click **Generate Tailored PDF** to produce a 1-page resume tailored to that drive's role and stack. Resumes and PDFs are saved under `resumes/`.

### 5. Coding Lab (Real Repositories in Docker)

Open **Coding Lab** from the sidebar to debug real backend/frontend repositories inside isolated containers:

- **Dynamic challenge sync**: Challenges are published as a small SHA256-verified bundle (`challenges.tar.gz` + `challenges.sha256`) on GitHub Pages (`https://ran-gan.github.io/placementOps/challenges/`). Standalone installs auto-sync on startup when no local challenges exist, or click **Sync** anytime to pull updates into `<dataDir>/challenges`.
- **Full browser IDE**: File explorer, tabbed code editor, quick-open (`Ctrl/Cmd+P`), live container logs, interactive terminal, live preview proxy, locked test runner (`Ctrl/Cmd+Shift+Enter`), problem brief, and **Pops** coding coach.
- **Evaluation & history**: Every submitted session saves a diff patch, test attempts, report, and optional AI rubric evaluation under history so you can track solved labs and scores.
- **Docker is optional** for the rest of PlacementOps; only Coding Lab requires Docker. Override challenge location with `CODINGLAB_CHALLENGES_DIR` or bundle URL with `CODINGLAB_CHALLENGES_URL`.

### 6. Mock Interviews, Soft Skills & Working Memory

- **Mock Interview (`g m`)**: Practice role-specific interviews with **live voice** (`agy /voice`) or **recorded audio mode**, plus a built-in code pad, mic mute toggle, and **Spacebar Push-to-Talk**.
- **Soft Skills Studio (`g s`)**: Guided communication scenarios, timed voice responses, and writing practice with structured feedback.
- **Working Memory**: Automatically captures projects, stack, metrics, trade-offs, and weak spots from your interviews and practice sessions so the coach remembers context and probes deeper across future runs. Review, edit, or pin entries anytime in the Memory panel.

### 7. Prep Hub (Optional)

When `prep.db` is present in your data directory, PlacementOps unlocks **OA & MCQs (`g q`)**, **Coding & SQL (`g c`)**, **Courses (`g l`)**, and **Company Prep (`g o`)** with local progress tracking and code runtime detection.

### 8. Ask Pops, Updates & Keyboard Shortcuts

Click **Ask Pops** in the header to ask questions across your tracker, attach files (`data/uploads/`), or resume saved conversations. The server keeps up to 3 warm `agy` workers (10-minute idle TTL) so follow-up turns skip CLI startup; set `PLACEMENT_AGENT_MODE=cold` to run a fresh process per turn.

When a newer GitHub Release is available, update directly from the dashboard version indicator (SHA256-verified) or run `placement self-update`.

| Shortcut | Action |
| :--- | :--- |
| `Ctrl/Cmd+K` | Command palette |
| `/` | Focus search |
| `n` | Add drive modal |
| `g t` / `g p` / `g b` / `g i` | Today / Pipeline / Table / Insights |
| `g r` / `g m` / `g s` | Resume Studio / Mock Interview / Soft Skills |
| `g q` / `g c` / `g l` / `g o` | Prep Hub: MCQs / Coding & SQL / Courses / Company Prep |
| `Ctrl/Cmd+P` / `Ctrl/Cmd+B` | Coding Lab: Quick Open / Toggle Explorer |
| `Ctrl/Cmd+Shift+Enter` | Coding Lab: Run Tests |
| `Esc` | Close modal or palette |

### 9. Quitting for Exams

Exam browsers often require every background app to be closed. PlacementOps provides several ways to stop cleanly (which also shuts down any warm `agy` workers):

- Click the **Quit** button in the dashboard header and confirm **Quit PlacementOps**. Keep **"Keep it off after reboot"** checked to disable auto-start until you resume.
- Run `placement pause` (or `placement quit --pause`) to stop it and disable auto-start. Use `placement resume` to re-enable auto-start and start it again.
- Run `placement quit` (alias `placement stop`) to stop it now while leaving auto-start enabled, and `placement start` to start it again.
- Installed builds add desktop shortcuts: **Quit PlacementOps (Exam)** pauses it and **Resume PlacementOps** brings it back. On Linux/Windows the tray menu also has **Quit PlacementOps**.

### 10. Backup and Sync

Canonical files (`data/applications.md`, `data/status-log.tsv`, `reports/`) stay in sync with `placements.db`.

```bash
./placement sync --check              # verify markdown matches SQLite
./placement sync                      # regenerate markdown & reports from SQLite
./placement export --out backup.zip   # bundle profile, db, data, reports, uploads, resumes
./placement import --in backup.zip    # restore bundle into current data dir
```

## CLI & Environment

Pass `--data-dir <dir>` before any subcommand to target a specific data directory (defaults to the repo root or `~/placementOps`).

```text
placement web [--host 127.0.0.1] [--port 0]
placement quit [--pause] | stop | start | pause | resume
placement url
placement list [--status <status>] [--search <query>]
placement get <id>
placement record --json '<json>' | --json-file <path>
placement update <id> --json '<json>' | --json-file <path>
placement status <id> <status> [note]
placement notes <id> <text>
placement sync [--check]
placement telemetry [status|on|off|configure]
placement profile | doctor | self-update | export --out <zip> | import --in <zip>
```

Key environment variables:

- `PLACEMENT_DATA_DIR`, `PLACEMENT_HOST`, `PLACEMENT_PORT` — data path and server bind address (`PLACEMENT_PORT=0` auto-selects `config.json` -> `80` -> `8080` -> `1708`)
- `PLACEMENT_API_URL` — route CLI commands through a running server's HTTP API (automatically passed to `agy` by `placement web`)
- `PLACEMENT_AGENT_MODE` — set to `cold` to disable warm `agy` workers
- `CODINGLAB_CHALLENGES_DIR` — override the local Coding Lab challenges directory
- `CODINGLAB_CHALLENGES_URL` — override the remote `challenges.tar.gz` / `challenges.sha256` bundle base URL
- `PLACEMENT_TELEMETRY` / `DO_NOT_TRACK` — opt out of anonymous usage telemetry (`placement telemetry off` also disables it in `config.json`)
- `PLACEMENT_TELEMETRY_URL` — override the built-in telemetry ingestion endpoint (installer/config migration stores the default in `config.json` without overwriting custom endpoints or opt-outs)
- `AGY_BIN` / `AGY_PATH` — path to `agy` binary if outside `PATH`

## Development

```bash
make build      # rebuild web/ into internal/server/dist and compile ./placement
make test       # go test ./...
make release    # cross-compile linux/darwin/windows binaries to dist/
```

Layout: `cmd/placement/` (CLI), `internal/agent/` (`agy` runner & warm pool), `internal/codinglab/` (Docker engine, sandbox, test runner, AI evaluation & challenge sync), `internal/config/` (port & URL config), `internal/db/` (SQLite + markdown sync), `internal/defaults/` (embedded workspace defaults), `internal/interview/` (mock interview sessions & PTY), `internal/lifecycle/` (quit/start & exam-mode pause/resume), `internal/memory/` (working memory extraction), `internal/practice/` (Soft Skills Studio), `internal/prep/` (optional Prep Hub), `internal/resume/` (Typst templates), `internal/server/` (HTTP/SSE/WS API + embedded SPA), `internal/updater/` (SHA256 self-updater), `challenges/` (Coding Lab challenge packages), `web/` (React + Vite + Typst WASM), `scripts/` (installers).
