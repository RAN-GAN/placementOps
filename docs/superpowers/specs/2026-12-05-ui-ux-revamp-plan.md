# UI/UX Revamp — Plan

Date: 2026-12-05
Scope: `web/` frontend, plus a short list of backend endpoints where the UI is
blocked by missing data.
Builds on: `docs/superpowers/specs/2026-11-15-web-ui-redesign.md` (shipped) and
`design.md` (Vercel monochrome direction).
Goal: turn a good-looking tracker into a fast daily driver: one place that answers
*"what do I need to do next?"* in under 10 seconds.

---

## 1. Where the product stands

The November redesign fixed the layout defects and gave the app a coherent
monochrome identity. What ships today is visually disciplined but optimised for
*demonstration*, not for a student opening it every morning for six months.

Three structural gaps:

1. **The home screen is a board, not a decision.** It opens on six pipeline
   columns and shows nothing about urgency, deadlines, or what is stalled.
2. **Legibility is below the floor.** Most metadata is 9.5–11.5px, and the two
   muted greys fail WCAG AA on their own surfaces.
3. **The UI asks the user to be the database.** Manual entry makes the student
   type the verdict, the CGPA cutoff, the fit score, and the tier by hand.

Everything else — the drawer, the table, the agent, the analytics — is
undermined by those three.

### Keep (do not "modernise" away)

- Monochrome, hairline geometry, zero decoration, tabular figures.
- Drag-to-advance, inline stage select, hover-revealed row actions.
- Drawer + modal patterns and the SSE agent stream.
- One binary, no runtime JS dependencies, hash deep links.

---

## 2. Audit

Severity: **P0** blocks daily use · **P1** causes errors or friction · **P2** polish.

### P0 — Legibility and trust

| # | Finding | Evidence |
| --- | --- | --- |
| 1 | Secondary metadata is 9.5–10.5px across cards, tables, labels, and the agent. | `KanbanBoard.tsx:311–350`, `TableView.tsx:172–310`, `AgentDrawer.tsx:140–160` |
| 2 | `ink-3` `#6a6a6a` is **3.66:1** on panel and `ink-4` `#4a4a4a` is **2.21:1** — both fail AA for text, and `ink-4` fails the 3:1 non-text minimum. | `tailwind.config.js:22–26`; used for deadlines, counts, timestamps, empty states, footer |
| 3 | The footer reports `sqlite in sync` from a hardcoded string. There is no health check behind it. | `App.tsx:332–343` |
| 4 | Status-change failures are silent — only `console.error`, no rollback, no toast. | `App.tsx:135–154` |
| 5 | "Save notes" is cosmetic: spinner clears after a fixed 500ms, no dirty state, no error path. | `PlacementDetail.tsx:98–102` |
| 6 | Google Fonts is loaded from the network in a local-first, offline-capable app. | `web/index.html:7–9` |

### P1 — Workflow defects

| # | Finding | Evidence |
| --- | --- | --- |
| 7 | No "Today" / action queue. `deadline`, `oa_date`, and `interview_date` exist in the model; only `deadline` is surfaced, and never as "due in 2 days". | `types.ts:32–34`, `lib/format.ts:6–17` |
| 8 | People spend their time on the **Pipeline**, but it is not linkable: filters, search, and sort are local component state and are lost on tab switch or refresh. Pipeline and Table use different filter UIs for the same concept. | `KanbanBoard.tsx:47–52`, `TableView.tsx:52–56` |
| 9 | Closing the detail drawer leaves `?id=1` in the hash, so Back/Forward and refresh re-open it unpredictably. | `App.tsx:104–116` |
| 10 | Manual add asks for verdict, min CGPA, fit %, and tier — data the system can derive — and hardcodes campus defaults (`7.0` CGPA, `2028`, `85%`, `"Coimbatore / Hybrid"`). | `AddPlacementModal.tsx:57–63,167` |
| 11 | No duplicate detection before recording. | `AddPlacementModal.tsx:138–184` |
| 12 | Deleting a record uses the native `confirm()` dialog. | `PlacementDetail.tsx:155` |
| 13 | The agent records through the CLI with no preview step: the student cannot see or correct the parsed payload before it is written. | `AgentDrawer.tsx:406–409` |
| 14 | Analytics presents a **snapshot**, not a funnel. A drive that reached Offer and was later closed counts only as Closed. `avg_ctc`/`max_ctc` average *company* packages across every drive with a number, not packages received. | `internal/db/repository.go:312–348` |
| 15 | "Velocity" is advertised but never shown, even though `status_history` already stores every transition with timestamps. | `internal/db/sqlite.go:85–95`, `README.md` |
| 16 | Stage names are inconsistent: the model says `Rejected`, the board says `Closed`; `OA Scheduled` is not how students say it (`Assessment`). | `KanbanBoard.tsx:19–26`, `TableView.tsx:23–30` |
| 17 | No way to edit the profile from the UI; a read-only header string and an analytics panel are the only surfaces. | `App.tsx:244–251`, `AnalyticsView.tsx:157–207` |

### P2 — Consistency and polish

| # | Finding |
| --- | --- |
| 18 | Type scale has 10 ad-hoc sizes (9, 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5) plus 16/21. |
| 19 | ~60 raw hex values in components (`#08080a`, `#141416`, `#17171a`, `#3f3f46`, `#d99a2b`, …) bypass the token layer. |
| 20 | Four select implementations, three button styles, three chip styles, three empty states. |
| 21 | No focus trap, no scroll lock, no focus restoration in the drawer or modal; only an Escape listener. |
| 22 | No `aria-sort` on sortable table headers; no `aria-live` for errors/toasts; no skip link. |
| 23 | Touch targets are 22–28px (`KanbanBoard` actions, table row actions, header buttons). |
| 24 | No loading skeletons — views render empty until fetch resolves. |
| 25 | No virtualization; all six columns render every card. Fine at 4 drives, poor at 200. |
| 26 | `h-screen` + `overflow:hidden` breaks on mobile browser chrome; should be `100dvh`. |
| 27 | Labels `Ask agy`, `Add drive` disappear below `lg`/`md` with no tooltip fallback on touch. |
| 28 | Branding says `PlacementOps`; the product, README, and binary say `Placement Tracker`. |

---

## 3. Direction

**"Field ops, not a demo."** Keep the monochrome console, but make it a *daily
instrument*: calmer density, honest status, and one obvious next action.

Five principles for every screen:

1. **Answer, don't display.** Each view leads with the decision, not the dataset.
2. **Legible before dense.** 12px is the floor for content; density is a user
   preference, not a default.
3. **One state, many lenses.** Filters live in the URL and apply across views.
4. **Progressive disclosure.** Four facts on a card, the rest one click away.
5. **Never lie.** No fake sync badges, no fake saves, no silent failures.

Anti-patterns remain as written in `design.md`: no gradients, no glass, no neon,
no pills inside pills, no decorative animation.

---

## 4. Design system v2

### 4.1 Color

Keep the surface ladder; raise the text ladder. Contrast measured against the
surface it is used on (`#0a0a0b` panel).

| Token | Value | Use | Contrast |
| --- | --- | --- | --- |
| `canvas` | `#000000` | app background | — |
| `panel` | `#0a0a0b` | panels, sheets | — |
| `card` | `#0c0c0e` / hover `#111113` | cards, inputs | — |
| `overlay` | `#121214` | modal/sheet lift | — |
| `line` | `#1c1c20` | hairlines | non-text |
| `line-strong` | `#2f2f36` | control borders | 1.9:1 (decorative) |
| `text-1` | `#f2f2f2` | headings, values | 17.4:1 |
| `text-2` | `#b4b4b4` | body, roles | 9.4:1 |
| `text-3` | `#8a8a8a` | metadata, labels | **5.6:1** |
| `text-4` | `#6b6b6b` | decorative only, never body | 3.9:1 |
| `ok` | `#34d399` | eligible / offer | 10.3:1 |
| `warn` | `#fbbf24` | borderline / due soon | 11.9:1 |
| `bad` | `#f87171` | ineligible / overdue | 7.2:1 |
| `info` | `#93b4ff` | upcoming OA/interview | ~8:1 |

Rules:

- `text-4` never carries information. It is for separators and disabled glyphs.
- Meaning is never colour-only: every verdict and deadline state pairs a dot or
  icon with a word.
- Focus ring: 2px `#a8a8a8` with 2px offset (≥3:1 against canvas and controls).

### 4.2 Type

Collapse ten sizes into seven. Sizes are CSS px; mobile body is larger.

| Role | Size / weight / tracking | Use |
| --- | --- | --- |
| Micro | 10 / 500 / `0.06em` uppercase | table headers, section labels only |
| Caption | 11 / 400 | timestamps, report IDs, secondary mono |
| Body S | 12 / 400 / `-0.01em` | dense table cells, card metadata |
| Body | 13 / 400 / `-0.01em` | default prose, descriptions |
| Title S | 15 / 600 / `-0.015em` | card and panel titles |
| Title | 18 / 600 / `-0.02em` | view titles |
| Display | 24 / 600 / `-0.03em` | KPI values, empty-state headline |

- Mobile body becomes 14px; form inputs become 16px to prevent iOS zoom.
- Mono stays Geist Mono for money, percentages, dates, IDs, paths, counts.
- Self-host Geist + Geist Mono (`woff2`, `font-display: swap`, preloaded regular
  and semibold only). Remove the Google Fonts request so the app works offline.

### 4.3 Space, shape, motion

- Spacing scale: 2 / 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32 / 48.
- Control heights: 28 (compact), 32 (default), 36 (mobile). Touch targets get a
  44px hit area via padding, even when the visual is 28px.
- Radius: 4 controls, 6 cards/popovers, 10 sheets/modals.
- Motion tokens: 120ms micro, 180ms enter, 240ms sheet, `ease-out`; all disabled
  under `prefers-reduced-motion`.
- Z-index scale: 10 sticky, 20 dropdown, 30 chrome, 40 sheet, 50 modal,
  60 toast, 70 command palette.

### 4.4 Primitives to extract

One file per primitive under `web/src/ui/`, consumed by every view. No raw hex
outside `ui/tokens`.

`Button` (primary / secondary / ghost / danger · sm/md) · `IconButton` ·
`Select` · `Field` (label, hint, error, required) · `Textarea` · `Checkbox` ·
`FilterChip` · `Badge` · `StatusPill` · `VerdictPill` · `DeadlineChip` ·
`Card` · `Sheet` (focus trap, scroll lock, swipe-dismiss) · `ConfirmDialog` ·
`Toast` / `ToastProvider` · `Tooltip` · `EmptyState` · `Skeleton` ·
`SegmentedControl` · `Tabs` · `Menu` · `CommandPalette`.

Acceptance: `grep -rn "#[0-9a-fA-F]\{6\}" web/src/components` returns nothing.

---

## 5. Information architecture

```
Today  ·  Pipeline  ·  Table  ·  Insights  ·  More
                                      └ Profile · Data · Preferences · Help
```

- **≥1024px:** a 200px left sidebar with counts. Sidebar is the single nav
  pattern; remove the top tabs. It also hosts saved views and the profile block.
- **<1024px:** bottom bar with 4 items + `More`; the header keeps only
  search, and the primary add action.
- **⌘K / Ctrl-K** command palette from anywhere: search drives, jump to a view,
  add a drive, ask agy, export.
- **Shortcuts:** `/` search · `n` new drive · `g t/p/b/i` go to view ·
  `j`/`k` move rows · `Enter` open · `Esc` close · `?` shortcut sheet.
- **URL is state:** `#today`, `#pipeline?q=acme&verdict=eligible&sort=deadline`,
  `#pipeline?drive=12`, `#insights?range=90d`. Closing a drawer removes `drive`.

---

## 6. View-by-view

### 6.1 Today (new — the home screen)

**Job:** pick the next action in under 10 seconds.

Layout:

- **Left (primary):** "Action queue" grouped by urgency.
  - `Overdue` — deadline passed, still Discovered.
  - `Due in 48h` — application deadlines.
  - `Upcoming` — `oa_date` / `interview_date` within 7 days.
  - `Waiting on them` — Applied/Assessment with no update in 7+ days.
  - `Stale` — no status change in 14+ days.
  Each row: company · role · one-line reason · deadline chip · primary action
  (`Apply`, `Log update`, `Open`). Max 5 per group, "view all" links to a
  filtered Table.
- **Right (context):** season snapshot (drives / applied / interviews / offers),
  next 5 deadlines as a compact week strip, profile readiness (CGPA vs the
  cutoffs actually present in the tracker, not hardcoded), quick actions
  (`Paste a notice`, `Add manually`, `Ask agy`).
- **Empty state:** two CTAs — *Paste a notice* and *Add a drive manually* — plus
  a 3-line explanation of what the tracker will do. This replaces "No drives".

No backend change needed: urgency is derived from `deadline`, `oa_date`,
`interview_date`, `updated_at`, and `status`.

### 6.2 Pipeline

- Six stages, display labels only in v1: Discovered · Applied · Assessment ·
  Interview · Offer · Closed. (`Rejected` stays the stored enum until a
  migration; label mapping lives in one constant.)
- Column header: label, count, and an aging hint (oldest card age). `+` adds a
  drive directly into that stage.
- **Stage minimap** above the board on <1280px: a sticky strip of six counts;
  tapping scrolls to that column. Fixes the "one column, no idea what's left"
  mobile problem.
- Card, max four lines: company + verdict dot + report ID · role · package +
  location · deadline as `in 2d` (absolute on hover). Move the fit bar out of
  the card; it belongs in the drawer and the Table's optional column.
- Row actions: open · apply link · advance. Keyboard equivalent for every drag:
  select card, `Ctrl/⌘ + ←/→` moves stage.
- Multi-select mode with bulk stage change and archive.
- Empty column: one muted line, keep.
- Virtualize columns beyond 50 cards.

### 6.3 Table

- Shared toolbar (see §7): search, verdict chips, stage menu, date range, density,
  columns, export.
- Sticky first column (company) and sticky header; `aria-sort` on sortable
  headers; 32px compact / 44px comfortable rows.
- Default columns: Company & role · Location · Package · Eligibility · Fit ·
  Stage · Deadline · Updated. Tier and Job type move to the column chooser.
- Stage becomes a pill-button with a menu (consistent with the board), plus
  undo in a toast.
- Bulk select with a floating action bar: move stage, export selected, delete
  (confirm).
- Mobile: rows collapse to a two-line card with an expand chevron; no
  horizontal scroll under 768px.
- Footer: real `N records` + `Export CSV` + last refresh time.

### 6.4 Detail drawer

- Sticky header: company, role, report link, close. Then a **stage stepper** —
  six labelled dots that show progress and allow a jump, replacing the stage
  `<select>`.
- Verdict banner (accent edge, not a tinted block) followed by **Next action**
  (derived: apply, follow up, prepare for OA, prep interview, record outcome).
- Evidence grid: package, stipend, location, cutoff CGPA with pass/fail vs
  profile, allowed branches vs degree, batch, deadline. This is the product's
  trust anchor and deserves better than six bare values.
- Tabs: Overview · Preparation · Notice · **History**.
  - History reads `status_history` (new endpoint; see §10) and renders a
    vertical timeline with source and note.
  - "Open full report" uses the existing `GET /api/reports/{id}` that the UI
    currently ignores.
- Notes: debounced autosave + explicit save, dirty indicator, `⌘↵` to save,
  real error state.
- Delete moves into an overflow menu, uses `ConfirmDialog`, and offers undo via
  toast.
- Sheet behaviour: focus trap, scroll lock, focus restored to the triggering
  card, full-screen on mobile with swipe-down dismiss.

### 6.5 Add / ingest

Split into two flows with one entry point.

- **Ingest (default):** dropzone → message → *Evaluate with agy*. After the run,
  show a **review card** with the parsed payload (company, role, package,
  deadline, verdict, fit) and two actions: *Record* / *Edit first*. The agent
  proposes; the student confirms. This is the highest-value trust fix in the app.
- **Manual:** six visible fields (company, role, package, deadline, apply URL,
  notice) + *More details* accordion (stipend, tier, location, job type,
  cutoff, batch). Verdict and fit are derived from `profile.json` and editable,
  with a one-line explanation of why.
- Inline validation on blur, errors under the field, required markers, focus
  moved to the first invalid field on submit.
- Duplicate guard: same company + role, or same apply URL → "Possible duplicate
  of #004" with *View* / *Add anyway*.
- Draft autosave to `localStorage`; guard against closing with unsaved changes.
- Uploads: per-file progress, type/size rejection inline, retry.
- The modal footer is sticky; the primary action stays visible at all sizes.

### 6.6 Agent

- Keep the drawer and the stream. Raise body text to 12px, monospace meta to 11px.
- Messages get timestamps and hover actions: copy, retry, and (for assistant
  turns that contain a JSON payload) *Insert into form*.
- Tool cards collapse by default into `3 tools used` with expand-on-click.
- Errors become actionable: message + *Retry*.
- Keep the "don't yank the scroll if the user scrolled up" behaviour; add a
  *Jump to latest* pill.
- Composer draft survives closing the drawer.
- `agy` status: ready/missing with a short "how to install / set `AGY_BIN`"
  popover instead of a dead-end red banner.

### 6.7 Insights (renamed from Analytics)

- **Funnel** built from *stage reached*, not current status: use
  `status_history` so a closed-after-offer drive still counts as an offer.
  Show counts, stage-to-stage conversion, and drop-off.
- **Velocity:** median days per stage and per stage transition, with `n` shown.
  This delivers the "velocity" promised in the README.
- **Time series:** drives evaluated and applications per week, 30/90/season
  toggle.
- **Packages:** separate *offers received* from *packages advertised*; show
  median with `avg` secondary; label small samples (`n=3 · indicative`).
- **Skills:** demanded skills vs your coverage (matching vs missing), not a
  single merged bar.
- **Deadline heatmap:** next 4 weeks.
- Every chart: a one-line text summary for screen readers, a table fallback,
  and explicit empty/loading/error states. No chart library needed — these are
  all bars and tracks.

### 6.8 Profile & Settings (new)

- Profile form (name, college, degree, branch, CGPA, backlogs, batch, skills)
  with validation; saves to `profile.json` (needs a write endpoint).
- Preferences: density, default view, date format, reduce motion.
- Data: export bundle, canonical-file status with **real** health checks,
  `agy` path, open data folder.
- About: version, build date, repo link, license.

### 6.9 System states

- Skeleton per view (board columns, table rows, KPI strip) instead of a blank
  canvas.
- Error boundary with a "server unreachable" panel and *Retry*.
- Toasts for every mutation: success, failure, undo. `aria-live="polite"`.
- Offline: banner when `/api/metrics` fails; the shell still renders.

---

## 7. Shared state and filter bar

One `useTrackerFilters` hook, persisted to the URL:

```
q, verdict[], stages[], tier[], dueWindow (overdue|48h|week|all),
sort (recent|deadline|fit|package|company), density, columns[]
```

- One `<FilterBar>` component renders on Today/Pipeline/Table.
- Saved views are named filter sets in `localStorage`, listed in the sidebar
  ("Due this week", "Eligible only", "Waiting on them").
- `App.tsx` keeps `placements`, `metrics`, `profile`; each view receives the
  filtered list. This removes the duplicated filtering logic in
  `KanbanBoard.tsx:84–102` and `TableView.tsx:58–80`.

---

## 8. Accessibility and responsive bar

- Contrast: zero text below 4.5:1; UI boundaries ≥3:1.
- Keyboard: every action reachable; visible 2px focus; trap + restore in
  overlays; skip link; `aria-sort`, `aria-current`, `aria-expanded`,
  `role="alert"`, `aria-live`.
- Touch: ≥44px hit areas, 8px gaps, no hover-only actions.
- `100dvh` instead of `100vh`; safe-area insets on the bottom bar.
- Test matrix: 375×667, 390×844, 768×1024, 1024×768, 1280×800, 1440×900,
  1920×1080; 200% browser zoom; reduced motion; VoiceOver/NVDA spot check.

---

## 9. Phases

Estimates are for one developer, frontend-only unless marked.

### Phase 0 — Guardrails (0.5 day)

- Tokens in `tailwind.config.js` + CSS variables; forbid raw hex in components.
- Add `npm run lint:hex` (grep) and `npm run typecheck` to the Makefile.
- Add Playwright screenshot check for the seven breakpoints (baseline first).

**Done when:** existing UI compiles with tokens, screenshots captured, no hex
outside `ui/`.

### Phase 1 — Foundations (2–3 days)

- Primitives list from §4.4; migrate existing controls to them.
- Toast provider; `ConfirmDialog`; `Sheet` with focus trap.
- URL-state router + shared filter hook + `FilterBar`.
- Skeletons, error boundary, self-hosted fonts.

**Done when:** no duplicate select/button/chip implementations, filters survive
view switches and refresh, no runtime font request.

### Phase 2 — Today + navigation (3–4 days)

- Today view with derived action queue and empty state.
- Sidebar (desktop) / bottom nav (mobile); remove top tabs.
- Command palette + shortcuts.

**Done when:** a user can answer "what next?" without opening a board; every
Today row deep-links to the filtered view or drawer.

### Phase 3 — Pipeline + Table (4–5 days)

- Board rework: card hierarchy, stage minimap, aging, keyboard moves,
  multi-select, virtualization.
- Table rework: shared toolbar, column chooser, density, bulk bar, mobile rows,
  `aria-sort`, export.

**Done when:** both views share one filter state; a 200-drive dataset scrolls at
60fps; no horizontal scroll at 375px.

### Phase 4 — Detail, Add, Agent (4–5 days)

- Drawer restructure (stepper, next action, evidence grid, history, notes).
- Add/ingest review-before-record, duplicate guard, derived verdict, draft save.
- Agent polish (timestamps, retry, collapse, insert-into-form).

**Done when:** a notice can go from paste to recorded drive with one
confirmation and zero typed metadata; every save/delete has feedback and undo.

### Phase 5 — Insights + Settings (3–4 days, some backend)

- Funnel from history, velocity, time series, package split, skill coverage.
- Profile editor and preferences.
- Real sync/health status.

**Done when:** every chart has an empty state and a table fallback; no KPI
averages advertised packages as received ones.

### Phase 6 — Bar-raising pass (2–3 days)

- Contrast audit, axe run, keyboard-only walkthrough.
- Responsive sweep at the seven breakpoints, 200% zoom.
- Loading/empty/error states for every surface.
- Delete the old components and dead styles.

**Done when:** zero axe violations of serious/critical impact; full keyboard
path; screenshots approved.

Total: ~4 weeks solo, shippable after each phase.

### Quick wins (do first, each ≤2h)

1. Raise `ink-3`/`ink-4` to the new values and bump 9.5px text to 11px.
2. Self-host fonts.
3. Remove the fake `sqlite in sync` line.
4. Add toasts for status/notes/delete success and failure.
5. Relative deadlines (`in 2d`) with absolute on hover.
6. Add `h-dvh`, `aria-sort`, and 44px hit areas on row actions.
7. Fix the hash when the drawer closes.
8. Replace `window.confirm` with an in-app dialog.

---

## 10. Backend dependencies

The UI is only partially blocked; each item is small.

| Need | Endpoint | Unlocks |
| --- | --- | --- |
| Status timeline | `GET /api/placements/{id}/history` (read `status_history`) | Drawer History, velocity |
| Funnel/velocity aggregates | extend `GET /api/metrics` with per-stage reached counts + stage durations | Honest Insights |
| Profile write | `PUT /api/profile` with validation + `.bak` | Profile settings |
| Duplicate check | `GET /api/placements?company=&role=` or a preflight POST | Duplicate guard |
| Health | extend `/api/metrics` or add `/api/health` with canonical-file + DB mtimes | Real sync badge |
| Export | `GET /api/export.csv` (or client-side) | Table export |
| Follow-up fields | add `follow_up_date`, `source`, `contact` to model + API | Reminders, source analytics |

Items marked "client-side" can ship before the backend.

---

## 11. Success measures

- **Time to next action** on Today: <10s (usability test, 5 users).
- **Paste → recorded drive:** <90s, with no typed verdict/CGPA/fit.
- **Contrast:** 0 text nodes under 4.5:1; 0 serious axe findings.
- **State:** filters, tab, and open drive fully represented in the URL.
- **Density:** 200-drive seed renders the board without dropping frames.
- **Feedback:** 100% of mutations have success, failure, and undo where
  applicable.

## 12. Open decisions

1. **Light mode:** recommend *not yet* — dark-only keeps the brand and halves the
   QA surface. Revisit after Phase 6.
2. **Sidebar vs top tabs:** recommend sidebar at ≥1024px (it gives saved views a
   home and removes the duplicated mobile/desktop nav patterns).
3. **Stage renaming:** recommend display-label-only now (`Assessment`, `Closed`);
   migrate the stored enum only when the ledger/report format can be versioned.
4. **Charts:** recommend hand-built bars/tracks; no charting dependency, given
   the local-first, no-runtime-deps constraint.

## 13. Out of scope

Light theme (this round), eligibility logic changes, agent prompt engineering,
report template changes, new CLI commands, mobile native app, authentication.
