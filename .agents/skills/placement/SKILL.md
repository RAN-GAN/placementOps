---
name: placement
description: Evaluate and track college placement and campus recruitment notices. Parses unstructured broadcast announcements (WhatsApp, Telegram, emails, portals), checks eligibility against profile.json, computes match score, generates a company-specific prep strategy (company intel, previously asked questions, high-yield plan), and persists or updates entries directly in PLacementOps.
---

# Campus Placement Evaluator & Tracker

This skill evaluates unstructured campus recruitment notices and registers them into the local PLacementOps.

## Ground rules
- Use `profile.json` as the source of truth for candidate eligibility.
- Never invent facts. If something is missing/unclear (CTC breakup, deadline timezone, eligibility clause, question patterns), mark it as `Unknown`.
- Separate **extracted from notice** vs **inferred/researched**.
- For company research / previously asked questions, prefer verifiable sources (official careers pages, reputable interview reports). If web tools are unavailable, say so and give best-effort prep based on role/company type.
- Check existing drives (`placement list`, or `./placement list` from a source checkout) before recording so updates target the matching drive cleanly.

## Workflow

### Step 1: Read candidate profile
Read `profile.json` (workspace root). Capture:
- Degree/program, branch, branch code, graduation year
- CGPA, 10th/12th (or equivalent), active/history backlogs
- Skills (languages, frontend/backend, databases, tools/devops, core CS)
- Projects and preferences

If profile is missing, tell the user to copy `profile.example.json` to `profile.json`.

### Step 2: Parse the notice
Extract (when present):
- Company, role, job type, tier, location
- CTC string + `ctc_numeric` (LPA number if clear), stipend
- Eligibility: min CGPA, allowed branches/degrees, batch/year, backlog policy
- Dates: application deadline, OA date, interview date/follow-up cues
- Apply URL, source (WhatsApp/Telegram/email/portal), contact person/email
- Selection rounds, raw notice text

Normalization rules: see `references/evaluation_rules.md`.

### Step 3: Eligibility + fit
- `eligibility_verdict`: `ELIGIBLE`, `BORDERLINE`, or `INELIGIBLE`.
- Always compare notice degree/branch/year/backlog/CGPA requirements against the actual profile.
- Give explicit `eligibility_reasons` bullets.
- Compute `match_score` (0-100), `matching_skills`, `missing_skills`.

### Step 4: Company research + prep strategy (required)
Build a practical prep strategy with these sections:

1. **Company snapshot** (researched): what the company does, product/domain, tech stack signals (if known), role expectations. Cite source links.
2. **Previously asked questions / patterns** (researched): common OA/coding/interview questions or patterns for this company+role. Include source links. If not verifiable, label as "unverified/common pattern".
3. **High-yield prep plan (7-day / 2-week adjustable)**:
   - DSA topics (company/role-specific)
   - Core CS (OS/DBMS/CN/OOP) focus
   - Project/story prep (map candidate projects to role)
   - Role-specific prep (backend/frontend/data/SDET etc.)
   - Day-by-day checklist with priorities
4. **30/60/90-min quick revision sheet**: top topics/questions to revise just before OA/interview.

Use web search/fetch tools when available. If unavailable, state limitation and still provide a role/company-type based plan.

### Step 5: Build record payload
Use this JSON shape (omit unknowns or use empty values):

```json
{
  "company_name": "Acme",
  "role": "SDE Intern",
  "job_type": "Internship + FTE",
  "tier": "Dream",
  "location": "Bengaluru",
  "ctc": "12 LPA",
  "ctc_numeric": 12,
  "stipend": "30000/month",
  "eligibility_verdict": "ELIGIBLE",
  "eligibility_reasons": ["CSE eligible", "CGPA 8.5 >= 7.0"],
  "min_cgpa": 7.0,
  "min_tenth_percentage": 60,
  "min_twelfth_percentage": 60,
  "max_active_backlogs": 0,
  "allowed_degrees": ["B.Tech", "B.E"],
  "allowed_branches": ["CSE", "IT"],
  "graduation_year": 2027,
  "match_score": 82,
  "matching_skills": ["Go", "SQL"],
  "missing_skills": ["System Design basics"],
  "prep_insights": ["...high-yield actions..."],
  "selection_rounds": ["OA", "Technical", "HR"],
  "deadline": "2026-12-10 17:00",
  "oa_date": "",
  "interview_date": "",
  "apply_url": "https://...",
  "source": "WhatsApp",
  "contact_person": "",
  "contact_email": "",
  "follow_up_date": "2026-12-08",
  "rejection_reason": "",
  "round_notes": "",
  "notes": "Short note",
  "raw_message": "<original notice>",
  "status": "Discovered",
  "uploaded_files_path": "data/uploads/<file>"
}
```

### Step 6: Persist decision automatically
- Execute the CLI directly to save or update the drive in the tracker (do NOT ask the user to manually review or click Record on a JSON payload):

```bash
placement record --json '<serialized_json>'
```

- If updating a specific drive by ID, you can also run:

```bash
placement update <id> --json '<serialized_json>'
```

- If `placement` is not on `PATH` (for example in a source checkout), use `./placement record --json '<serialized_json>'` or `go run ./cmd/placement record --json '<serialized_json>'` (or `update <id>`).
- Do NOT output a `record_payload` JSON draft block in your reply; summarize what was saved or updated instead.

### Step 7: Return evaluation receipt
Return concise markdown with:
- Company/role/tier/CTC/deadline
- Verdict + reasons
- Match score + matching/missing skills
- Company snapshot (with sources)
- Previously asked questions/patterns (with sources/labels)
- High-yield prep plan + quick revision sheet
- Action checklist (apply, follow-up, prep today)
- Record result (report number/path) if saved
