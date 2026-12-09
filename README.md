# PlacementOps

Local-first campus placement tracker and resume workspace. Combines a Go server, embedded React + Typst WASM dashboard, SQLite index, canonical Markdown/TSV files, and the Antigravity (`agy`) CLI.

## Install

### Docker + Host Bridge (Recommended)

Runs the web UI in a background Docker container while keeping `agy` CLI and Google auth native on your machine via `placement bridge`. No Go or Node.js required on the host.

**Linux / macOS:**

```bash
curl -fsSL https://raw.githubusercontent.com/RAN-GAN/placementOps/master/scripts/install.sh | bash
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/RAN-GAN/placementOps/master/scripts/install.ps1 | iex
```

If you already cloned the repo, run `./scripts/install.sh` (or `make install`) / `.\scripts\install.ps1` from the repo root instead.

The installer clones the repo into `~/placementOps` (`%USERPROFILE%\placementOps` on Windows, override with `PLACEMENT_INSTALL_DIR`), installs/starts Docker and `agy` if missing, extracts the native `placement` CLI, starts the container on the first free port (`80`, `8080`, or `1708`), and registers an always-on `placement bridge` service.

Open `http://placement.localhost` (or `:8080` / `:1708` if port `80` was busy). The installer opens this URL automatically once the service is ready.

Useful management commands (from `~/placementOps`):

```bash
make docker-up       # start or rebuild container
make docker-down     # stop container
make docker-logs     # tail container logs
```

Bridge service status:

```bash
systemctl --user status placement-bridge.service   # Linux
launchctl list | grep placementops                 # macOS
Get-ScheduledTask -TaskName PlacementOpsBridge     # Windows
```

<details>
<summary>Manual Docker Compose or migrating existing data</summary>

Manual setup:

```bash
cp .env.example .env   # set a random AGY_BRIDGE_TOKEN
mkdir -p placement-data
make docker-up
placement bridge --host 0.0.0.0 --port 8091 --data-dir ./placement-data --api-url http://127.0.0.1:80 --token "<token>"
```

Migrating from an existing local checkout into `./placement-data`:

```bash
./placement export --out backup.zip
placement --data-dir ./placement-data import --in backup.zip
docker compose restart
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

### 5. Ask Pops & Keyboard Shortcuts

Click **Ask Pops** in the header to ask questions across your tracker, attach files (`data/uploads/`), or resume saved conversations. The server keeps up to 3 warm `agy` workers (10-minute idle TTL) so follow-up turns skip CLI startup; set `PLACEMENT_AGENT_MODE=cold` to run a fresh process per turn.

| Shortcut | Action |
| :--- | :--- |
| `Ctrl/Cmd+K` | Command palette |
| `/` | Focus search |
| `n` | Add drive modal |
| `g p` / `g b` / `g i` / `g r` | Pipeline / Table / Insights / Resume Editor |
| `Esc` | Close modal or palette |

### 6. Backup and Sync

Canonical files (`data/applications.md`, `data/status-log.tsv`, `reports/`) stay in sync with `placements.db`.

```bash
./placement sync --check              # verify markdown matches SQLite
./placement sync                      # regenerate markdown & reports from SQLite
./placement export --out backup.zip   # bundle profile, db, data, reports, uploads, resumes
./placement import --in backup.zip    # restore bundle into current data dir
```

## CLI & Environment

Pass `--data-dir <dir>` before any subcommand to target a specific data directory (defaults to the repo root or `~/.placement-tracker`).

```text
placement web [--host 127.0.0.1] [--port 8080]
placement bridge [--host 0.0.0.0] [--port 8091] [--data-dir dir] [--api-url url] [--token tok]
placement list [--status <status>] [--search <query>]
placement get <id>
placement record --json '<json>' | --json-file <path>
placement update <id> --json '<json>' | --json-file <path>
placement status <id> <status> [note]
placement notes <id> <text>
placement sync [--check]
placement profile | doctor | export --out <zip> | import --in <zip>
```

Key environment variables:

- `PLACEMENT_DATA_DIR`, `PLACEMENT_HOST`, `PLACEMENT_PORT` — data path and server bind address
- `PLACEMENT_API_URL` — route CLI commands through a running server's HTTP API (set by `placement bridge`)
- `PLACEMENT_AGENT_MODE` — set to `cold` to disable warm `agy` workers
- `AGY_BIN` / `AGY_PATH` — path to `agy` binary if outside `PATH`
- `AGY_BRIDGE_URL`, `AGY_BRIDGE_PORT`, `AGY_BRIDGE_TOKEN` — container-to-host bridge settings

## Development

```bash
make build      # rebuild web/ into internal/server/dist and compile ./placement
make test       # go test ./...
make release    # cross-compile linux/darwin/windows binaries to dist/
```

Layout: `cmd/placement/` (CLI), `internal/agent/` (`agy` runner, pool, bridge), `internal/db/` (SQLite + markdown sync), `internal/resume/` (Typst templates), `internal/server/` (HTTP/SSE API + embedded SPA), `web/` (React + Vite + Typst WASM), `scripts/` (installers).
