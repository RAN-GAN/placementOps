# 🎯 Agent-Enabled Placement Tracker

> A local-first, agent-powered campus placement intelligence system. Built with Go, Bubble Tea TUI, embedded React Web Dashboard, and Antigravity (`agy`) CLI integration.
> Inspired by the architectural principles and rigor of [career-ops](https://github.com/santifer/career-ops).

---

## ✨ Features

- **🤖 Agentic Ingestion (`agy /placement <message>`)**:
  - Open terminal, type `agy`, and run `/placement <broadcast message from WhatsApp or Telegram>`.
  - Automatically parses messy announcements, extracts criteria, checks your eligibility against `profile.json` (CGPA, branch, active backlogs, graduation batch), calculates profile fit %, and creates tailored interview preparation roadmaps.
- **📄 Canonical Git-Diffable Files**:
  - `data/applications.md`: Human-readable summary table of all drives.
  - `reports/NNN-{company}-{date}.md`: Deep A–F evaluation report with test patterns, prep topics, and archived notice text.
  - `data/status-log.tsv`: Append-only transition ledger tracking funnel velocity.
  - `placements.db`: Derived fast SQLite index queryable by both interfaces.
- **💻 Dual Visual Interfaces**:
  - **Bubble Tea TUI (`./placement tui`)**:
    - Catppuccin Mocha theme with status tabs (`All`, `Eligible`, `Applied`, `OA`, `Interview`, `Offer`, `Rejected`).
    - Dual-pane layout, fast keyboard navigation (`j`/`k`, `Tab`, `1-7`), status changer (`s`), notes editor (`n`), and link opener (`o`).
  - **Embedded React Web Dashboard (`./placement web`)**:
    - Zero npm/node dependencies needed at runtime; entire SPA is embedded into the single Go binary via `embed.FS`.
    - Interactive **Kanban Pipeline Board**, sortable **Data Table**, **Funnel Velocity Analytics**, and company detail inspection drawer.

---

## 🚀 Quick Start

### 1. Configure Your Academic Profile
Edit `profile.json` in the root folder with your details:
```json
{
  "name": "Your Name",
  "education": {
    "college": "Your College",
    "degree": "B.Tech",
    "branch": "Computer Science and Engineering",
    "branch_code": "CSE",
    "graduation_year": 2026,
    "cgpa": 8.5,
    "active_backlogs": 0
  },
  "skills": {
    "languages": ["C++", "Python", "Go", "SQL"],
    "backend": ["Node.js", "Express", "FastAPI"],
    "databases": ["PostgreSQL", "MongoDB", "Redis"]
  }
}
```

Verify your profile anytime:
```bash
./placement profile
```

### 2. Evaluating Placement Notices with Antigravity (`agy`)
Open your terminal in the `placement-tracker` folder and launch `agy`:
```bash
agy
```

Inside `agy`, type `/placement` followed by any broadcast message from your college group:
```text
/placement
🚨 Campus Recruitment Alert 2026 Batch
Company: Amazon
Role: Software Development Engineer (SDE-1)
CTC: 28.5 LPA (15.5 Base + 3.5 Joining Bonus + 9.5 RSU)
Eligibility: B.Tech CSE / IT / ECE with CGPA >= 7.0 and 0 active backlogs
Deadline: Nov 14, 2026 5:00 PM
Apply Link: https://amazon.jobs/university/sde1-2026
```

The agent will evaluate your eligibility, match score, generate high-yield preparation tips, record it into the tracker, and print an evaluation receipt!

### 3. Launching the Bubble Tea TUI
Run:
```bash
./placement tui
# or
make tui
```

**Keybindings:**
- `↑` / `↓` or `k` / `j`: Navigate through placement drives
- `Tab` / `1-7`: Switch between status tabs
- `s`: Open status transition popup (`Applied`, `OA Scheduled`, `Interview`, `Offer`, `Rejected`)
- `o`: Open application link directly in your browser
- `n`: Add or edit personal notes
- `/`: Search by company, role, or skill
- `d`: Delete drive entry
- `q`: Quit

### 4. Launching the Web Dashboard
Run:
```bash
./placement web --port 8080
# or
make web
```

Open your browser at `http://localhost:8080`.
Features:
- **Kanban Board**: Drag/advance cards across stages.
- **Table View**: Full-text search, CTC sorting, and eligibility filters.
- **Analytics View**: Funnel conversion rates, compensation distribution, and top requested tech skills.
- **Detail Drawer**: Slide-out panel with company insights, prep roadmap, and notes.

---

## 🛠️ CLI Subcommands Reference

| Command | Description | Example |
| :--- | :--- | :--- |
| `placement tui` | Start interactive Bubble Tea TUI | `./placement tui` |
| `placement web` | Start embedded web dashboard | `./placement web --port 8080` |
| `placement list` | Print clean terminal table | `./placement list --status Applied` |
| `placement status` | Update drive status | `./placement status 1 "OA Scheduled"` |
| `placement notes` | Update interview notes | `./placement notes 1 "Cleared technical round 1"` |
| `placement get` | View full details as JSON | `./placement get 1` |
| `placement record` | Record placement from JSON | `./placement record --json '{...}'` |
| `placement sync` | Rebuild markdown & SQLite index | `./placement sync` |
| `placement profile`| Inspect candidate profile | `./placement profile` |

---

## 🏗️ Building From Source

Prerequisites: Go 1.24+ and Node.js (only needed to build web assets).

```bash
make build
```
This compiles the React SPA into Go's embedded filesystem and produces the standalone `placement` binary.
