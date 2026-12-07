# AGENTS.md — PLacementOps Instructions

This repository is an **Agent-Enabled PLacementOps** designed for college placement seasons.

## Architecture & Principles (Inspired by career-ops)

- **Local-first & Private**: No cloud database or credentials required.
- **Canonical Files**: `data/applications.md` (summary table), `reports/NNN-*.md` (detailed reports), and `data/status-log.tsv` (append-only ledger) are the permanent single source of truth.
- **Derived SQLite**: `placements.db` is an index for high-speed queries from the Web Dashboard, agent assistant, and CLI.
- **Agent Command Center**: `./placement web` serves the dashboard, `POST /api/upload` for documents, and `POST /api/agent/stream` to run `agy` with live SSE output. Conversations persist in `agent_conversations` and `agent_messages`.
- **Candidate Profile**: `profile.json` holds the candidate's academic standing (degree, branch, CGPA, grad year, backlogs) and tech skills. Treat it as personal/local data (gitignored). Start from `profile.example.json`. The dashboard's profile editor reads/writes it via `GET`/`PUT /api/profile`; saves are atomic and keep the previous version at `profile.json.bak`.
  - **Degree eligibility rule**: Always compare the notice's allowed degree/program against the candidate's actual degree from `profile.json`. If a notice restricts eligibility to degrees that do not include the candidate's degree (for example B.E/B.Tech-only when the candidate is in a different program), mark the verdict **`INELIGIBLE`** and explain why.

## Slash Command: `/placement <message>`

When the user runs `agy` in this directory and types `/placement <message>`:
1. Read `profile.json` for student credentials.
2. Parse the notice (company, role, tier, CTC, eligibility, batch/year, deadlines, links, rounds, source/contact, attachments).
3. Evaluate eligibility (`ELIGIBLE`, `BORDERLINE`, `INELIGIBLE`) against the actual profile (degree/branch/CGPA/year/backlogs), compute match score (0–100), and identify matching/missing skills.
4. Research company + role and previously asked questions/patterns (use web tools when available). Cite sources; label unverified/common patterns; do not invent facts.
5. Produce a prep strategy: company snapshot, asked-question patterns (OA/tech/HR), high-yield 7-day plan, project pitch, quick revision sheet.
6. Show the JSON payload as a draft (fenced ```json). DO NOT execute `./placement record` automatically; the user confirms recording in the dashboard.
   Include new tracking fields when known: `source`, `contact_person`, `contact_email`, `follow_up_date`, `rejection_reason`, `round_notes`, `uploaded_files_path`.
7. Present a markdown evaluation receipt + prep strategy + action checklist + "review and click Record in UI" instruction.

## Quick Commands
- Launch Web Dashboard + agent server: `./placement web --port 8080`
- Check setup: `./placement doctor`
- List Placements: `./placement list`
- View a Placement: `./placement get <id>`
- Update Status: `./placement status <id> <new_status>`
- Record from JSON: `./placement record --json '<payload>'`
- Sync/check canonical markdown: `./placement sync` / `./placement sync --check`
- Backup/restore: `./placement export --out backup.zip` / `./placement import --in backup.zip`
