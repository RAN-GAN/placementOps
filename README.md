# 🎯 Agent-Enabled PLacementOps

> A local-first campus placement command center. Built with Go, an embedded React dashboard, SQLite, and the Antigravity (`agy`) CLI.
> Inspired by the architectural principles and rigor of [career-ops](https://github.com/santifer/career-ops).

---

## ✨ Features

- **🤖 AI ingestion from the dashboard**:
  - Pick **Add drive → AI ingestion**, then paste a notice or drop a PDF/DOCX/screenshot.
  - The server drives `agy` over `--input-format stream-json`, streams the agent's text and tool activity into a live drawer, and automatically persists `agy`'s evaluations and drive updates to the tracker.
  - Conversations and messages persist in SQLite, and each conversation keeps a warm `agy` worker alive so follow-up questions reuse the same process and session.
- **📄 Canonical Git-Diffable Files**:
  - `data/applications.md`: Human-readable summary table of all drives.
  - `reports/NNN-{company}-{date}.md`: Deep A–F evaluation report with test patterns, prep topics, and archived notice text.
  - `data/status-log.tsv`: Append-only transition ledger tracking funnel velocity.
  - `data/uploads/`: Recruitment documents attached to a chat or drive.
  - `placements.db`: Derived fast SQLite index for the dashboard and CLI.
- **💻 Embedded React Web Dashboard (`./placement web`)**:
  - Zero npm/node dependencies needed at runtime; the SPA is embedded into the single Go binary via `embed.FS`.
  - Interactive **Kanban Pipeline Board**, sortable **Data Table**, **Funnel Velocity Analytics**, and company detail drawer.
  - **agy assistant**: markdown replies, tool badges, attachment pills, prompt chips, stop generation, and a persistent conversation history switcher (load or delete past sessions).
- **⌨️ Direct CLI**: `list`, `get`, `record`, `update`, `status`, `notes`, `sync`, and `profile` remain available for scripts and terminal work.

---

## 🚀 Self-Hosted (localhost)

### Prerequisites
- **Go** (for building from source)
- **Node.js/npm** only if you want to rebuild the web UI (`web/`) — the embedded dashboard is already shipped in `internal/server/dist`
- **`agy` CLI** (optional) for AI ingestion/chat; set `AGY_BIN` or `AGY_PATH` if it is not on `PATH`

### Build & Run
```bash
# build
go build -o placement ./cmd/placement

# or
make build

# run the local dashboard (binds to localhost by default)
./placement web --port 8080
```

Open `http://127.0.0.1:8080`.

### Data location
By default the tracker stores data next to the project/profile it finds:
- `profile.json` — your local candidate profile (gitignored)
- `placements.db` — derived SQLite index (gitignored)
- `data/applications.md` — canonical summary table (gitignored local data)
- `data/status-log.tsv` — append-only status ledger (gitignored local data)
- `reports/` — generated drive reports (gitignored local content)
- `data/uploads/` — uploaded notice documents (gitignored local content)

Templates are provided as `profile.example.json`, `data/applications.example.md`, and `data/status-log.example.tsv`.

## 🚀 Quick Start

### 1. Configure Your Academic Profile
Copy the example and edit it locally (`profile.json` is personal and gitignored):

```bash
cp profile.example.json profile.json
```

Fill in your details:

```json
{
  "name": "Your Name",
  "education": {
    "college": "Your College",
    "degree": "B.Tech",
    "branch": "Computer Science and Engineering",
    "branch_code": "CSE",
    "graduation_year": 2027,
    "cgpa": 8.0,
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

You can also edit it from the dashboard: click your name card at the bottom of the sidebar (desktop), the **profile.json** link on the Insights → Candidate standing panel, or run **Edit profile** from the command palette. The editor covers personal details, education, preferences, skills, projects, experience and certifications, plus a raw JSON tab. Saving validates the data, writes `profile.json` atomically, and keeps the previous version at `profile.json.bak`.

### 2. Launch the Web Dashboard

```bash
./placement web --port 8080
# or
make web
```

Open `http://localhost:8080`. The server finds `agy` in `$PATH` or `~/.local/bin/agy`; set `AGY_BIN` (or `AGY_PATH`) to override the location.

### 3. Evaluate a Notice

1. Click **Add drive**.
2. Stay on **AI ingestion**.
3. Paste a WhatsApp/Telegram/email notice, or drop a recruitment document.
4. Click **Evaluate with agy**.

The assistant drawer opens and streams the evaluation. `agy` reads `profile.json`, applies the placement skill, and automatically records or updates the drive in your tracker while refreshing the pipeline.

You can also ask follow-up questions in the same drawer ("build a 7-day prep plan", "which drives should I prioritize?"). The server resumes the persisted conversation.

#### Warm agent workers

Each conversation keeps a long-lived `agy` process alive (`--input-format stream-json`) so follow-up messages skip the ~5 s CLI boot and only pay for model generation. The pool keeps up to 3 idle workers, evicts the least-recently-used one at capacity, and reaps workers after 10 minutes idle. Stopping the server (`Ctrl+C` / `SIGTERM`) shuts the workers down cleanly.

- The server automatically falls back to spawning a fresh `agy` per turn if the installed build does not advertise `--input-format`, or if a worker dies mid-turn.
- Set `PLACEMENT_AGENT_MODE=cold` to force one process per turn (useful for debugging or if warm mode misbehaves).
- Cancelling a stream kills that conversation's worker; the next message starts a fresh one.

If replies seem slow, the bottleneck is usually model generation, not process startup — warm turns normally land in 3–10 s depending on prompt size.

### 4. Optional: terminal workflow

```bash
agy
```

Inside `agy`, type `/placement` followed by a broadcast message:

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

---

## 🛠️ CLI Subcommands Reference

| Command | Description | Example |
| :--- | :--- | :--- |
| `placement web` | Start the embedded dashboard and agent server | `./placement web --port 8080` |
| `placement list` | Print clean terminal table | `./placement list --status Applied` |
| `placement status` | Update drive status | `./placement status 1 "OA Scheduled"` |
| `placement notes` | Update interview notes | `./placement notes 1 "Cleared technical round 1"` |
| `placement get` | View full details as JSON | `./placement get 1` |
| `placement record` | Record or update placement from JSON | `./placement record --json '{...}'` |
| `placement update` | Update an existing placement by ID | `./placement update 1 --json '{...}'` |
| `placement sync` | Rebuild markdown & SQLite index | `./placement sync` / `./placement sync --check` |
| `placement profile`| Inspect candidate profile | `./placement profile` |
| `placement doctor`| Check local setup and agy availability | `./placement doctor` |
| `placement export`| Export profile/db/data/reports/uploads zip | `./placement export --out backup.zip` |
| `placement import`| Import a backup zip into data dir | `./placement import --in backup.zip` |

### HTTP API

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/placements` | List/filter drives |
| `POST` | `/api/placements` | Record a manual drive |
| `PATCH` | `/api/placements/{id}/status` | Update status |
| `POST` | `/api/upload` | Save documents under `data/uploads/` |
| `POST` | `/api/agent/stream` | Run an `agy` turn and stream SSE events |
| `GET` | `/api/agent/conversations` | List persisted conversations |
| `GET` | `/api/agent/conversations/{id}` | Load a conversation and its messages |
| `DELETE` | `/api/agent/conversations/{id}` | Delete a conversation and its messages |
| `GET` | `/api/agent/status` | Check whether `agy` is available |

---

## 🏗️ Building From Source

Prerequisites: Go 1.24+ and Node.js (only needed to build web assets).

```bash
make build
```

This compiles the React SPA into Go's embedded filesystem and produces the standalone `placement` binary.

Useful targets:

```bash
make build-web   # rebuild internal/server/dist
make build-cli   # rebuild ./placement
make test        # run Go tests
```

---

## 📂 Repository Layout

```
cmd/placement/          CLI entrypoint and subcommands
internal/agent/         agy process runner and stream-json parser
internal/db/            SQLite schema, repository, markdown sync
internal/models/        Placement, profile, and conversation types
internal/server/        HTTP API, SSE streaming, embedded SPA
web/                    React + Vite dashboard source
data/                   applications.md, status-log.tsv, uploads/
reports/                Permanent per-drive evaluation reports
profile.json            Candidate profile
placements.db           Derived SQLite index
```
