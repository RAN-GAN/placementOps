Implementation plan (split into tasks)
Phase 0 — Ship-safe cleanup (do first)
-   P0.1 Untrack personal/local data paths
- Keep profile.example.json tracked; stop tracking profile.json (use profile.json locally, gitignored).
- Keep empty templates for data/applications.md and data/status-log.tsv as *.example.* or bootstrap-on-first-run; untrack real local canonical data.
- Decide policy for reports/ and data/uploads/ (ignore user content, keep .gitkeep).
- Acceptance: fresh clone has no personal data; existing local setup still runs.
-   P0.2 Docs + CLI consistency pass
- Remove stale TUI references/wording everywhere; align README/AGENTS/skill with actual commands.
- Add “self-hosted localhost” setup: prerequisites, build, run, data location, agy optional.
- Acceptance: README commands match ./placement help.
-   P0.3 Build/release hygiene
- Fix go.mod toolchain/version to a real, supported Go version; verify go test ./....
- Add make release/build instructions for Linux/macOS/Windows; document Node-only-for-web-build.
- Stop committing runtime artifacts except intentional embedded internal/server/dist (document policy).
Phase 1 — Reliable local install (self-hosted MVP)
-   P1.1 Config/data directory
- Support a user data dir (default ~/.placement-tracker/ or XDG), with --data-dir/env override.
- Store/migrate profile.json, placements.db, data/, reports/, uploads/.
- Acceptance: binary works outside repo; multiple users don’t depend on repo layout.
-   P1.2 First-run bootstrap
- On first run: create dirs, copy templates, prompt/init profile if missing.
- Add placement doctor (checks profile, DB, canonical files, agy availability).
- Acceptance: new user goes from install -> placement web -> working dashboard.
-   P1.3 Backup/restore
- Add placement export / placement import (zip of profile+db+data+reports+uploads).
- Add UI button for export.
- Acceptance: export from one machine imports cleanly on another.
Phase 2 — Core product correctness
-   P2.1 Deterministic validation
- Validate required fields, enums (status, verdict, tier), CGPA/CTC/date formats in CLI+API.
- Add duplicate detection (company+role+deadline/URL) with explicit override.
- Acceptance: bad payloads return clear errors; duplicates are flagged.
-   P2.2 Status/record integrity
- Add DB constraints/indexes and small migration system.
- Make status-log/report/apps-table updates transactional/consistent; add sync --check.
- Acceptance: DB and markdown never drift after status/note/record operations.
-   P2.3 Better tracking fields (minimal)
- Add source, contact, round notes/dates, follow-up date, rejection reason.
- Expose in API/UI/detail drawer and report template.
- Acceptance: user can track a drive through the full funnel without editing raw files.
Phase 3 — AI ingestion (agy-optional)
-   P3.1 agy capability UX
- Show clear “agy available/missing” state, install/path help (AGY_BIN).
- Graceful fallback to manual entry when agy unavailable.
- Acceptance: no dead-end UI when agy is missing.
-   P3.2 Safer agent run pipeline
- Preview parsed payload before record (confirm/edit), show command/result/errors.
- Store prompt/attachments/result metadata per run; handle timeouts/cancel cleanly.
- Acceptance: user can see and correct what will be recorded.
-   P3.3 Document parsing flow
- Harden upload limits/types; support PDF/DOCX/text/image attachment metadata.
- Add “extract -> review -> record” step (not auto-record only).
- Acceptance: notice+document ingestion works with user confirmation.
Phase 4 — UX polish for daily use
-   P4.1 Dashboard workflow
- “Needs action / overdue / upcoming deadline” views, filters, sorting, quick status updates.
- Per-drive checklist and follow-up reminders (local notifications or ICS export).
- Acceptance: user can pick next action from dashboard in <10s.
-   P4.2 Data portability
- CSV/JSON export for placements; printable/shareable report view.
- Import existing CSV/spreadsheet with field mapping.
- Acceptance: user can migrate in/out without DB knowledge.
Phase 5 — Quality & safety
-   P5.1 Tests
- Unit: repo/markdown sync/status transitions/agent parser.
- API: placements, upload, agent stream (mocked runner).
- E2E smoke: record -> list/get -> status update -> markdown/report updated.
- Acceptance: CI passes on clean machine.
-   P5.2 Local security defaults
- Keep bind default 127.0.0.1; warn/require token if non-local bind.
- Upload size/type limits, path sanitization, safe markdown rendering.
- Acceptance: safe defaults for self-hosted localhost use.
Suggested order to execute: P0.1 → P0.2/P0.3 → P1.1/P1.2 → P2.1/P2.2 → P3.1 → P1.3. This gets it shippable for other users first, then more powerful.