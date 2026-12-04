---
name: placement
description: Evaluate and track college placement and campus recruitment notices. Parses unstructured broadcast announcements (WhatsApp, Telegram, emails, portals), checks eligibility against profile.json, computes match score, generates high-yield prep roadmaps, and persists entries via the placement CLI.
---

# Campus Placement Evaluator & Tracker

This skill evaluates unstructured campus recruitment notices (WhatsApp, Telegram, email broadcasts) and registers them into the placement tracker.

## Operational Workflow

When the user invokes `/placement <message>` or pastes a placement notice:

### Step 1: Read Candidate Profile
Inspect the candidate's profile in `profile.json` (at the root of the workspace). Read the student's:
- Degree, branch, branch code, graduation year
- CGPA, 10th/12th (or equivalent) marks
- Active backlogs and backlog history
- Tech skills (languages, frameworks, databases, tools, core CS)
- Target roles and preferences

Use the profile as the source of truth for eligibility. Do not assume a specific degree; always compare the notice requirements against the actual profile.

### Step 2: Parse the Placement Notice
Extract structured attributes from the raw message:
- **Company Name**: Normal case name (e.g., "Google", "Amazon", "JPMorgan Chase").
- **Role / Designation**: (e.g., "Software Development Engineer (SDE-1)", "Graduate Trainee").
- **Job Type**: `Full-time`, `Internship + FTE`, `6-Month Internship`, or `Summer Internship`.
- **Tier**: `Super Dream` (>20 LPA), `Dream` (10-20 LPA), `Core` (6-10 LPA), or `Mass` (<6 LPA).
- **Location**: Cities mentioned or "Remote" / "Hybrid".
- **CTC / Package**: Complete string (e.g. "18 LPA (14 Base + 4 Bonus)") and extracted numerical float value (`ctc_numeric`).
- **Stipend**: Monthly stipend if mentioned (e.g. "₹80,000 / month").
- **Eligibility Criteria**:
  - Minimum CGPA required (e.g., `7.5`). If none stated, set to `0.0`.
  - Allowed branches (e.g., `["CSE", "IT", "ECE"]`).
  - Graduating batch / year (e.g., `2026`).
  - Backlog policy (e.g., "0 active backlogs allowed").
- **Deadlines & Schedules**:
  - Application deadline timestamp / date.
  - Online Assessment (OA) date & time.
  - Interview schedule.
- **Application Link**: Registration URL, Google Form, Superset link, or portal link.
- **Selection Process**: Ordered list of rounds (OA, Tech 1, Tech 2, HR).

### Step 3: Candidate Evaluation & Scoring
1. **Hard Eligibility Verdict**:
   - Compare the candidate's degree, branch, CGPA, grad year, and backlogs from `profile.json` against the notice criteria.
   - If the notice restricts eligibility to degrees/programs that do not include the candidate's actual degree, verdict is `INELIGIBLE`.
   - Set `eligibility_verdict` to `ELIGIBLE`, `BORDERLINE`, or `INELIGIBLE`.
   - Provide explicit bullet points in `eligibility_reasons` explaining the verdict.
2. **Profile Fit & Skill Match (0–100%)**:
   - Compare required skills with `profile.json` skills.
   - List `matching_skills` (skills in profile that company demands).
   - List `missing_skills` (skills demanded that candidate should prepare or review).
   - Assign a realistic `match_score` (percentage between 0 and 100).
3. **High-Yield Prep Roadmap (`prep_insights`)**:
   - Formulate 3–5 targeted, high-yield preparation tips tailored to the company and role:
     * Specific DSA focus areas (e.g., "Company heavily tests Graph Algorithms and DP on Strings").
     * Core CS topics (e.g., "Review DBMS Indexing, ACID guarantees, and OS Thread synchronization").
     * Project talking points (e.g., "Highlight the distributed cache project from your profile").

### Step 4: Persist via Placement CLI
Construct the JSON payload and execute the CLI command:

```bash
./placement record --json '<serialized_json>'
```

If the binary `./placement` is not yet compiled, run:
```bash
go run cmd/placement/main.go record --json '<serialized_json>'
```

The CLI will:
- Claim the next report number (`NNN`).
- Write `reports/NNN-{company}-{date}.md`.
- Insert into `placements.db`.
- Append to `data/status-log.tsv`.
- Update the canonical table `data/applications.md`.

### Step 5: Deliver Evaluation Receipt to the User
Output a crisp, human-friendly Markdown evaluation card in the chat:
- **Header Card**: Company, Role, Tier, CTC, Status (`Discovered`).
- **Verdict Badge**: `✅ ELIGIBLE` / `⚠️ BORDERLINE` / `❌ INELIGIBLE` with reason bullets.
- **Fit Meter**: Match percentage score + Matching & Missing skill tags.
- **Key Dates**: Application deadline countdown + OA dates.
- **Prep Insights**: High-yield study topics for this specific drive.
- **Action Links**: Direct application link and command to open the web dashboard (`./placement web`).
