-- PlacementOps anonymous telemetry schema (Cloudflare D1 / SQLite)
-- Zero PII: stores only random install_id, event names, coarse metadata, OS/arch, and version.

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  install_id TEXT NOT NULL,
  event TEXT NOT NULL,
  command TEXT,
  feature TEXT,
  status TEXT,
  view TEXT,
  source TEXT,
  verdict TEXT,
  duration_ms INTEGER,
  has_attachments INTEGER,
  did_mutate_drive INTEGER,
  is_existing_user INTEGER,
  drives_bucket TEXT,
  version TEXT NOT NULL,
  os TEXT NOT NULL,
  arch TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_events_created_at ON events(created_at);
CREATE INDEX IF NOT EXISTS idx_events_event_created ON events(event, created_at);
CREATE INDEX IF NOT EXISTS idx_events_install_created ON events(install_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_version_created ON events(version, created_at);
