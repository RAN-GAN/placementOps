# AGENTS.md — Placement Tracker Instructions

This repository is an **Agent-Enabled Placement Tracker** designed for college placement seasons.

## Architecture & Principles (Inspired by career-ops)

- **Local-first & Private**: No cloud database or credentials required.
- **Canonical Files**: `data/applications.md` (summary table), `reports/NNN-*.md` (detailed reports), and `data/status-log.tsv` (append-only ledger) are the permanent single source of truth.
- **Derived SQLite**: `placements.db` is an index for high-speed queries from the Bubble Tea TUI and Web Dashboard.
- **Candidate Profile**: `profile.json` holds the candidate's academic standing (CGPA, branch, grad year, backlogs) and tech skills.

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
- Launch Bubble Tea TUI: `./placement tui`
- Launch Web Dashboard: `./placement web --port 8080`
- List Placements: `./placement list`
- Update Status: `./placement status <id> <new_status>`
