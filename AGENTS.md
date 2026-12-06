# AGENTS.md — Placement Tracker Instructions

This repository is an **Agent-Enabled Placement Tracker** designed for college placement seasons.

## Architecture & Principles (Inspired by career-ops)

- **Local-first & Private**: No cloud database or credentials required.
- **Canonical Files**: `data/applications.md` (summary table), `reports/NNN-*.md` (detailed reports), and `data/status-log.tsv` (append-only ledger) are the permanent single source of truth.
- **Derived SQLite**: `placements.db` is an index for high-speed queries from the Web Dashboard, agent assistant, and CLI.
- **Agent Command Center**: `./placement web` serves the dashboard, `POST /api/upload` for documents, and `POST /api/agent/stream` to run `agy` with live SSE output. Conversations persist in `agent_conversations` and `agent_messages`.
- **Candidate Profile**: `profile.json` holds the candidate's academic standing (degree, branch, CGPA, grad year, backlogs) and tech skills. Treat it as personal/local data (gitignored). Start from `profile.example.json`.
  - **Degree eligibility rule**: Always compare the notice's allowed degree/program against the candidate's actual degree from `profile.json`. If a notice restricts eligibility to degrees that do not include the candidate's degree (for example B.E/B.Tech-only when the candidate is in a different program), mark the verdict **`INELIGIBLE`** and explain why.

## Slash Command: `/placement <message>`

When the user runs `agy` in this directory and types `/placement <message>`:
1. Read `profile.json` for student credentials.
2. Parse the notice (Company, Role, Tier, CTC, Min CGPA, Allowed Branches, Batch, Deadlines, Links, Skills).
3. Evaluate eligibility (`ELIGIBLE`, `BORDERLINE`, `INELIGIBLE`), match score (0–100%), and formulate high-yield prep topics.
4. Record into the tracker by running:
   ```bash
   ./placement record --json '<json_payload>'
   ```
5. Present the user with a formatted evaluation receipt and action checklist.

## Quick Commands
- Launch Web Dashboard + agent server: `./placement web --port 8080`
- List Placements: `./placement list`
- View a Placement: `./placement get <id>`
- Update Status: `./placement status <id> <new_status>`
- Record from JSON: `./placement record --json '<payload>'`
