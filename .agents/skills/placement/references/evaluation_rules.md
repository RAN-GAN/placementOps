# Campus Placement Evaluation Rubric & Parsing Rules

## 1. Branch / Department Mapping
College broadcast announcements use diverse abbreviations. Normalize them to standard branches:
- **CSE**: Computer Science, CS, CS&E, C&IT, Computing, Software Engineering
- **IT**: Information Technology, InfoTech
- **ECE**: Electronics & Communication, Electronics & Telecom, E&C, ETC
- **EE / EEE**: Electrical & Electronics, Electrical Engineering
- **ME / Mech**: Mechanical Engineering
- **CE / Civil**: Civil Engineering
- **AI/ML / DS**: Artificial Intelligence, Machine Learning, Data Science, AI&DS

If a notice states "All Circuit Branches", it includes CSE, IT, ECE, EEE.
If a notice states "All Branches eligible" or "Open to all", treat branch as eligible (still check degree/year/backlogs/CGPA).
If a notice states "Core Branches only", confirm whether CSE/IT is excluded.

## 2. CGPA & Cutoff Logic
- If a message states "CGPA >= 7.0" or "Cutoff 7.0":
  - Student CGPA >= cutoff: `ELIGIBLE` (on CGPA)
  - Student CGPA within 0.1 below cutoff (e.g. 6.95 for 7.0): `BORDERLINE`
  - Student CGPA < cutoff: `INELIGIBLE`
- If no CGPA is mentioned: assume no explicit cutoff stated; mark CGPA criterion as unknown/not stated (do not invent one).

## 3. Backlog Rules
- "No active backlogs", "0 standing arrears", "No live KTs": 0 active backlogs required.
- "No history of backlogs": 0 history required.
- If student violates stated policy: `INELIGIBLE`.

## 4. Placement Tier Classification
- **Super Dream**: CTC > 20 LPA (or monthly stipend > 75,000 INR)
- **Dream**: CTC 10 LPA to 20 LPA (or monthly stipend 40,000 - 75,000 INR)
- **Core / Mid**: CTC 6 LPA to 10 LPA (or monthly stipend 20,000 - 40,000 INR)
- **Mass IT / Service**: CTC < 6 LPA

## 5. Prep Strategy Rules (company + role specific)

### A. Company research (do this before giving prep)
Collect and summarize:
- What the company does (product/service/domain), customers, business model (if public)
- Role expectations for the exact title (SDE/SDET/Data/Analyst etc.)
- Tech stack/process signals from official careers page, engineering blog, or credible reports
- Recent hiring pattern for this role (intern/FTE, rounds) when available

Always include source links. If no reliable info found, say "No verified public info found" and proceed with role-based prep.

### B. Previously asked questions / patterns
Provide 3 sections:
- **OA/Coding patterns**: topics, difficulty, sample question patterns
- **Technical interview**: common DS/Algo/CS/project questions
- **HR/Managerial**: common behavioral/company-fit questions

Rules:
- Prefer verified sources (company career pages, interview experiences on reputable platforms, candidate reports with dates).
- Label each item as `verified` (source link) or `unverified/common pattern`.
- Do not claim "exact question asked" unless source clearly states it.
- Tailor to role and level (intern vs FTE).

### C. High-yield prep plan
Generate a plan the candidate can execute:
- **Top 5 priorities** (highest ROI for this company/role)
- **7-day plan** (day-wise: DSA, CS, project, mock)
- **Company-specific focus** (based on research)
- **Project pitch**: 2-3 projects/stories from profile to highlight and why
- **Quick revision sheet** (30-60 min): formulas/topics/questions to glance before OA/interview

### D. Role/company heuristics (use only as fallback)
- **Big Tech / Product**: Graphs, DP, Trees, Sliding Window, stacks/queues; OS/DBMS/CN; scalability trade-offs in projects.
- **Fintech / Quant**: DSA, probability, bit manipulation, puzzles, C++/systems, low-latency reasoning.
- **Startups / Fullstack**: API design, debugging, projects, SQL, framework depth, practical coding.
- **SDET/QA**: testing fundamentals, automation, SQL, APIs, edge cases, basic DSA.

When using heuristics, label them as fallback assumptions.
