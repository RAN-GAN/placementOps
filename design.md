# Vercel Brand Guidelines & Design Specification

## Vercel Product and Brand Context
Treat these as official engineering and career operations surfaces. Help students, engineering leaders, and recruiters understand evidence, evaluate eligibility criteria, test assumptions, and make decisions.

Make the interface precise, calm, direct, technically literate, evidence-led, editorial, and restrained. Build confidence through clarity, proof, and command of the material. Never manufacture confidence through hype, decoration, novelty, false certainty, or exaggerated claims.

Start with the user's job:
- Understand recruitment requirements, eligibility cutoffs, and deadlines.
- Track progression through Discovered, Applied, OA Scheduled, Interview, Offer, Closed.
- Audit evidence (CGPA cutoffs, standing backlogs, eligible degree branches, CTC packages).

## Design Principles

### 1. Typography
- **Geist Sans**: All prose, headings, labels, controls, tables, KPIs, dates, counts, percentages, durations, and financial figures.
- **Geist Mono**: Code, commands, file paths, raw tokens, timestamps, report IDs, and short operational identifiers.
- **Tabular Figures (`tabular-nums`)**: Applied to all numbers, CTC, percentages, and dates for precise optical alignment.
- Defined type hierarchy:
  - Page Title: 20px / font-semibold / tracking-tight
  - Section Headings: 14px / font-semibold / tracking-tight
  - Body: 13px / font-normal / leading-relaxed
  - Labels & Metadata: 11px-12px / font-medium
  - Operational tags: 10px-11px font-mono

### 2. Color, Surfaces, and Boundaries
- **Monochrome Foundation**:
  - Root canvas: `#000000` or `#0a0a0a`
  - Panel / Column surface: `#111111`
  - Card surface: `#171717`
  - Card hover surface: `#1f1f1f`
  - Subtle borders: `#262626`
  - Default borders: `#333333`
  - Text primary: `#ededed`
  - Text secondary: `#a1a1a1`
  - Text muted: `#666666`
- **Semantic Color Only**:
  - Eligible: Emerald (`#10b981`)
  - Borderline: Amber (`#f59e0b`)
  - Ineligible: Red (`#ef4444`)
  - Active action: Indigo/White contrast
- **Hard Reject**:
  - No decorative gradients, glowing borders, or colored neon blobs.
  - No fake depth or glassmorphism blurs that reduce contrast.
  - No pills inside pills.

### 3. Layout Geometry & Grid
- Viewport-filling application structure:
  - Header: 48px fixed height, subtle 1px divider.
  - Main area: fills 100% of available viewport width and height (`h-[calc(100vh-48px)]`).
  - Kanban columns: fixed width (310px), independent internal scrolling, horizontal board scroll when overflowing.
  - Cards: 100% column width, vertical stacking with 10px spacing. Zero card overlapping under any viewport resolution.
- Responsive breakpoints tested: 1920x1080, 1440x900, 1366x768, 1024x768, 768x1024, 390x844.

### 4. Evidence-Led Data Presentation
- Tables: Semantic `<table>` with header, body, and baseline alignment. Numeric columns right-aligned.
- Recruitment Funnel: Clean progress tracks with step labels, counts, and transition rates.
- Academic Standing: Verifiable criteria matching student CGPA and degree against company thresholds.
