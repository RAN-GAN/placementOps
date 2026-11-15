# Web UI Redesign — Spec

Date: 2026-11-15
Scope: `web/` frontend only. No API, database, or CLI changes.
Direction: refined Vercel monochrome (see `design.md`).

## Problem

The dashboard ships every feature it needs, but five defects undermine it:

1. Pipeline columns (320px × 6) overflow a 1440px viewport; "Offer" is clipped with no
   scroll affordance.
2. Empty columns render a 300px dashed placeholder, so a small dataset reads as broken.
3. Table cells wrap ("7 LPA + allowances" over three lines), giving ragged row heights.
4. Analytics stretches the funnel to match the adjacent panel, leaving dead space, and the
   "Drives Evaluated" bar is a constant 100% with nothing to compare against.
5. Mobile stacks three toolbar rows above the data and leaves a 290px column in a 78px gutter.
   The footer command hint wraps, and two header controls lose their labels.

Additionally, six stage colors, six verdict colors, and colored icons all compete; the
palette stops carrying meaning.

## Design

### Tokens

| Role | Value |
| --- | --- |
| Canvas | `#000000` |
| Panel | `#0a0a0b` |
| Card | `#0c0c0e`, hover `#111113` |
| Hairline | `#1c1c20`, strong `#2b2b31` |
| Text | `#ededed` / `#9b9b9b` / `#6a6a6a` / `#4a4a4a` |
| Eligible | `#10b981` |
| Borderline / urgent deadline | `#f59e0b` |
| Ineligible | `#ef4444` |

Color is reserved for verdict, offer count, and deadlines inside 48 hours. Stage dots,
stage-tinted badges, and KPI icons are removed. Numbers are tabular everywhere.

### Type

- Company / panel titles: 12.5px, 600, tracking `-0.015em`
- Secondary body, roles: 11.5px, 400
- Micro labels: 9.5–10.5px, uppercase, tracking `0.08em`
- Mono: Geist Mono for CTC, percentages, dates, report IDs, paths, and counts
- Page-level figure: 21px, 500 (KPI values)

### Chrome

- Header 52px: mark + wordmark + `v1.0`, underline tabs (Pipeline / Table / Analytics),
  spacer, profile as plain text, one 28px icon button, one white primary button.
- View toolbars 44px with a bottom hairline; verdict filter chips carry their counts, so
  the "N of M opportunities" sentence is gone.
- Desktop footer 26px with the `agy /placement` hint and ledger status.
- Mobile (<768px): bottom tab bar with icon + label replaces the footer; header keeps a
  single icon-only "+" action; nav tabs in the header are hidden.

### Pipeline

- Columns are equal-width (`flex-1 basis-0 min-w-[190px]`) regions divided by vertical
  hairlines, not six bordered boxes. All six fit at ≥1200px; narrower viewports scroll.
- Mobile: one column per viewport width with CSS scroll snapping.
- Card: name + report ID, role, package + stipend + tier, 2px fit track, deadline,
  hairline footer with verdict dot + word and hover-revealed actions.
- Empty column: single muted "No drives" line, no dashed box.
- Existing behaviors unchanged: drag between columns, click to open drawer, advance-stage
  shortcut, search, verdict filter, sort.

### Table

- Fixed layout, one line per cell with ellipsis; 46px rows; sticky header.
- Columns: `#`, Company & role, Location, Tier, Package, Eligibility, Fit, Stage,
  Deadline, Actions (hover-revealed).
- Stage remains an inline `<select>`; sorting stays on the numeric columns.

### Analytics

- One divided stat strip for the six KPIs; no per-card boxes or icons.
- Funnel bars are normalized against `total_drives`, with each stage's share shown in mono.
  End-to-end conversion sits in the panel footer.
- Candidate standing and skills use hairline rows, not nested boxes.
- No non-functional controls: the mock's "All tiers" select is dropped.

### Drawer and modal

Structure and behavior unchanged; surfaces, spacing, tab styling, section borders, and
form fields move onto the same tokens. Verdict banner becomes an accent-edged row instead
of a full tinted block. Modal footer is sticky with a white primary action.

## Implementation

Files rewritten: `web/src/index.css`, `web/tailwind.config.js`, `web/src/App.tsx`,
`web/src/components/{KanbanBoard,TableView,AnalyticsView,PlacementDetail,AddPlacementModal}.tsx`,
`web/index.html`.

Behavioral contract preserved: same `fetch` endpoints and verbs, same hash routing
(`#pipeline`, `#table`, `#analytics`, `?id=`, `modal=add`), same React state shape, same
drag-and-drop and status/notes/delete callbacks.

No new runtime dependencies. Icons stay within the set already imported by the app.

## Verification

1. `npm run build` in `web/` succeeds with no TypeScript errors.
2. Headless screenshots at 1440×900 and 390×844 match the approved direction for all three
   views.
3. `internal/server/dist` is rebuilt so the embedded binary serves the new UI.
4. Manual pass: drag a card, change a stage from the table, open the drawer, save notes,
   add a drive via the modal.

## Out of scope

Light theme, new endpoints, new pages, charting library, and any change to eligibility
evaluation logic.
