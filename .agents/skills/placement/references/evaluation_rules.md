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
If a notice states "All Branches eligible" or "Open to all", verdict is ELIGIBLE regardless of branch.

## 2. CGPA & Cutoff Logic
- If a message states "CGPA >= 7.0" or "Cutoff 7.0":
  - If student CGPA >= cutoff: `ELIGIBLE`
  - If student CGPA is within 0.1 of cutoff (e.g. 6.95 with 7.0 required): `BORDERLINE` (some companies allow rounding or re-verification)
  - If student CGPA < cutoff: `INELIGIBLE`
- If no CGPA is mentioned: Assume no cutoff or standard college threshold (6.0), mark `ELIGIBLE`.

## 3. Backlog Rules
- "No active backlogs", "0 standing arrears", "No live KTs": Must have 0 active backlogs.
- "No history of backlogs": Must have 0 historical backlogs.
- If student has backlogs and policy forbids: `INELIGIBLE`.

## 4. Placement Tier Classification
- **Super Dream**: CTC > 20 LPA (or monthly stipend > 75,000 INR)
- **Dream**: CTC 10 LPA to 20 LPA (or monthly stipend 40,000 - 75,000 INR)
- **Core / Mid**: CTC 6 LPA to 10 LPA (or monthly stipend 20,000 - 40,000 INR)
- **Mass IT / Service**: CTC < 6 LPA

## 5. High-Yield Prep Roadmap Generation
- **Big Tech / Product (Google, Microsoft, Amazon, Uber, Atlassian, Oracle, etc.)**:
  - Heavy DSA focus: Graphs (BFS/DFS, Dijkstra), Dynamic Programming, Trees, Sliding Window, Monotonic Stacks.
  - Core CS: Operating Systems (Process synchronization, mutex vs semaphore, virtual memory), DBMS (Indexing, B+ Trees, ACID, Transactions).
  - Projects: Concurrency, scalability, latency trade-offs, database schema design.
- **Fintech / Quant / High-Frequency (Goldman Sachs, Morgan Stanley, DE Shaw, Tower Research, etc.)**:
  - Algorithms, Bit manipulation, Probability, Puzzles, Low-latency C++/Go, Memory management.
- **Startups / Fast-growing Tech**:
  - Fullstack frameworks (React, Node, Go, Python), REST/gRPC API design, Docker, system architecture, past projects and code quality.
