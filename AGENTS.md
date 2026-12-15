# AGENTS.md — PLacementOps Instructions

This repository is an **Agent-Enabled PLacementOps** designed for college placement seasons.

## Architecture & Principles (Inspired by career-ops)

- **Local-first & Private**: No cloud database or credentials required.
- **Anonymous Telemetry (Opt-out)**: PlacementOps sends only anonymous usage counts (`install_id` UUID, event type, `agy` feature/status/duration, drive action/status, coarse active UI minutes, OS/arch, and binary version) — never `profile.json`, company names, resumes, or notice text. Disable anytime via `placement telemetry off`, `PLACEMENT_TELEMETRY=0`, `DO_NOT_TRACK=1`, or the Setup UI toggle.
- **Canonical Files**: `data/applications.md` (summary table), `reports/NNN-*.md` (detailed reports), and `data/status-log.tsv` (append-only ledger) are the permanent single source of truth.
- **Derived SQLite**: `placements.db` is an index for high-speed queries from the Web Dashboard, agent assistant, and CLI.
- **Agent Command Center**: `placement web` (or `./placement web` from source) serves the dashboard, `POST /api/upload` for documents, and `POST /api/agent/stream` to run `agy` directly with live SSE output. Conversations persist in `agent_conversations` and `agent_messages`. `placement web` injects `PLACEMENT_DATA_DIR` and `PLACEMENT_API_URL` into `agy` so CLI mutations route cleanly through the running server's HTTP API.
- **Candidate Profile**: `profile.json` holds the candidate's academic standing (degree, branch, CGPA, grad year, backlogs) and tech skills. Treat it as personal/local data (gitignored). Start from `profile.example.json`. The dashboard's profile editor reads/writes it via `GET`/`PUT /api/profile`; saves are atomic and keep the previous version at `profile.json.bak`.
  - **Degree eligibility rule**: Always compare the notice's allowed degree/program against the candidate's actual degree from `profile.json`. If a notice restricts eligibility to degrees that do not include the candidate's degree (for example B.E/B.Tech-only when the candidate is in a different program), mark the verdict **`INELIGIBLE`** and explain why.

## Slash Command: `/placement <message>`

When the user runs `agy` in this directory and types `/placement <message>`:
1. Read `profile.json` for student credentials.
2. Parse the notice (company, role, tier, CTC, eligibility, batch/year, deadlines, links, rounds, source/contact, attachments).
3. Evaluate eligibility (`ELIGIBLE`, `BORDERLINE`, `INELIGIBLE`) against the actual profile (degree/branch/CGPA/year/backlogs), compute match score (0–100), and identify matching/missing skills.
4. Research company + role and previously asked questions/patterns (use web tools when available). Cite sources; label unverified/common patterns; do not invent facts.
5. Produce a prep strategy: company snapshot, asked-question patterns (OA/tech/HR), high-yield 7-day plan, project pitch, quick revision sheet.
6. Persist your decision directly via the CLI (first check `placement list` / `placement get <id>` if updating an existing drive; use `./placement` if running from a source checkout):
   - New or updated drive: `placement record --json '<json_payload>'` (automatically updates an existing drive if the same company+role already exists)
   - Explicit update by ID: `placement update <id> --json '<json_payload>'`
   Include new tracking fields when known: `source`, `contact_person`, `contact_email`, `follow_up_date`, `rejection_reason`, `round_notes`, `uploaded_files_path`.
7. Present a markdown evaluation receipt + prep strategy + action checklist + saved/updated drive ID and report number. Do NOT output a `record_payload` draft or ask the user to confirm in the UI.

## Quick Commands
(Prefix with `./placement` if running directly from a source checkout without `placement` on `PATH`.)
- Launch Web Dashboard + agent server: `placement web` (auto-selects `80 -> 8080 -> 1708` and saves to `config.json`)
- Print saved dashboard URL: `placement url`
- Quit / restart server: `placement quit` (`stop`) / `placement start`
- Exam mode (quit + disable auto-start): `placement pause` / `placement resume`
- Check setup: `placement doctor`
- List Placements: `placement list`
- View a Placement: `placement get <id>`
- Update Status: `placement status <id> <new_status>`
- Record or update from JSON: `placement record --json '<payload>'`
- Update by ID from JSON: `placement update <id> --json '<payload>'`
- Sync/check canonical markdown: `placement sync` / `placement sync --check`
- Backup/restore: `placement export --out backup.zip` / `placement import --in backup.zip`
