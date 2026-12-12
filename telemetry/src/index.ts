interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

export interface Env {
  DB: D1Database;
  DASHBOARD_PASSWORD?: string;
}

const MAX_BODY_BYTES = 1024;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION_RE = /^(dev|v?[0-9]+\.[0-9]+(\.[0-9]+)?([+-][0-9A-Za-z.-]+)?)$/;

const ALLOWED_EVENTS = new Set([
  "web_start",
  "drive_created",
  "drive_updated",
  "drive_status_changed",
  "drive_deleted",
  "agent_run",
  "resume_compiled",
  "cli_command",
  "self_update",
  "time_spent",
]);

const ALLOWED_COMMANDS = new Set([
  "web",
  "url",
  "record",
  "update",
  "list",
  "get",
  "status",
  "notes",
  "sync",
  "profile",
  "doctor",
  "export",
  "import",
  "self-update",
  "version",
  "telemetry",
]);

const ALLOWED_FEATURES = new Set([
  "chat",
  "onboarding_parse",
  "resume_assistant",
  "resume_import",
  "resume_tailor",
]);

const ALLOWED_STATUSES = new Set([
  "ok",
  "error",
  "cancelled",
  "Discovered",
  "Applied",
  "OA Scheduled",
  "Interview",
  "Offer",
  "Rejected",
]);

const ALLOWED_VIEWS = new Set([
  "pipeline",
  "table",
  "insights",
  "resumes",
  "onboarding",
  "agent_drawer",
]);

const ALLOWED_SOURCES = new Set(["agent", "web", "web_manual", "cli"]);
const ALLOWED_VERDICTS = new Set(["ELIGIBLE", "BORDERLINE", "INELIGIBLE"]);
const ALLOWED_BUCKETS = new Set(["0", "1-5", "6-20", "20+"]);
const ALLOWED_OS = new Set(["linux", "darwin", "windows"]);
const ALLOWED_ARCH = new Set(["amd64", "arm64", "386"]);

const ALLOWED_KEYS = new Set([
  "install_id",
  "event",
  "command",
  "feature",
  "status",
  "view",
  "source",
  "verdict",
  "duration_ms",
  "has_attachments",
  "did_mutate_drive",
  "is_existing_user",
  "drives_bucket",
  "version",
  "os",
  "arch",
]);

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function optionalEnum(val: unknown, allowed: Set<string>): string | null | undefined {
  if (val === undefined || val === null || val === "") return null;
  if (typeof val !== "string" || !allowed.has(val)) return undefined;
  return val;
}

function optionalBoolInt(val: unknown): number | null | undefined {
  if (val === undefined || val === null) return null;
  if (typeof val !== "boolean") return undefined;
  return val ? 1 : 0;
}

function optionalDurationMs(val: unknown): number | null | undefined {
  if (val === undefined || val === null) return null;
  if (typeof val !== "number" || !Number.isFinite(val)) return undefined;
  const rounded = Math.round(val);
  if (rounded < 0 || rounded > 86_400_000) return undefined;
  return rounded;
}

async function handleIngest(request: Request, env: Env): Promise<Response> {
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ error: "payload too large" }, 413);
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return jsonResponse({ error: "invalid body" }, 400);
  }
  if (rawText.length === 0 || rawText.length > MAX_BODY_BYTES) {
    return jsonResponse({ error: "invalid payload size" }, rawText.length > MAX_BODY_BYTES ? 413 : 400);
  }

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse({ error: "expected JSON object" }, 400);
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "invalid json" }, 400);
  }

  for (const key of Object.keys(payload)) {
    if (!ALLOWED_KEYS.has(key)) {
      return jsonResponse({ error: `unexpected field: ${key}` }, 400);
    }
  }

  const installID = typeof payload.install_id === "string" ? payload.install_id.trim().toLowerCase() : "";
  const event = typeof payload.event === "string" ? payload.event.trim() : "";
  const version = typeof payload.version === "string" ? payload.version.trim() : "";
  const os = typeof payload.os === "string" ? payload.os.trim().toLowerCase() : "";
  const arch = typeof payload.arch === "string" ? payload.arch.trim().toLowerCase() : "";

  if (!UUID_V4_RE.test(installID)) {
    return jsonResponse({ error: "invalid install_id" }, 400);
  }
  if (!ALLOWED_EVENTS.has(event)) {
    return jsonResponse({ error: "invalid event" }, 400);
  }
  if (!version || version.length > 32 || !VERSION_RE.test(version)) {
    return jsonResponse({ error: "invalid version" }, 400);
  }
  if (!ALLOWED_OS.has(os)) {
    return jsonResponse({ error: "invalid os" }, 400);
  }
  if (!ALLOWED_ARCH.has(arch)) {
    return jsonResponse({ error: "invalid arch" }, 400);
  }

  const command = optionalEnum(payload.command, ALLOWED_COMMANDS);
  const feature = optionalEnum(payload.feature, ALLOWED_FEATURES);
  const status = optionalEnum(payload.status, ALLOWED_STATUSES);
  const view = optionalEnum(payload.view, ALLOWED_VIEWS);
  const source = optionalEnum(payload.source, ALLOWED_SOURCES);
  const verdict = optionalEnum(payload.verdict, ALLOWED_VERDICTS);
  const drivesBucket = optionalEnum(payload.drives_bucket, ALLOWED_BUCKETS);
  const durationMs = optionalDurationMs(payload.duration_ms);
  const hasAttachments = optionalBoolInt(payload.has_attachments);
  const didMutateDrive = optionalBoolInt(payload.did_mutate_drive);
  const isExistingUser = optionalBoolInt(payload.is_existing_user);

  if (
    command === undefined ||
    feature === undefined ||
    status === undefined ||
    view === undefined ||
    source === undefined ||
    verdict === undefined ||
    drivesBucket === undefined ||
    durationMs === undefined ||
    hasAttachments === undefined ||
    didMutateDrive === undefined ||
    isExistingUser === undefined
  ) {
    return jsonResponse({ error: "invalid optional field value" }, 400);
  }

  await env.DB.prepare(
    `INSERT INTO events (
      install_id, event, command, feature, status, view, source, verdict,
      duration_ms, has_attachments, did_mutate_drive, is_existing_user,
      drives_bucket, version, os, arch
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      installID,
      event,
      command,
      feature,
      status,
      view,
      source,
      verdict,
      durationMs,
      hasAttachments,
      didMutateDrive,
      isExistingUser,
      drivesBucket,
      version,
      os,
      arch
    )
    .run();

  return new Response(null, { status: 204 });
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ba = new Uint8Array(ha);
  const bb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

async function isAuthorized(request: Request, env: Env): Promise<boolean> {
  const expected = (env.DASHBOARD_PASSWORD || "").trim();
  if (!expected) {
    return false;
  }
  const auth = request.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    return constantTimeEqual(token, expected);
  }
  if (auth.startsWith("Basic ")) {
    try {
      const decoded = atob(auth.slice(6).trim());
      const idx = decoded.indexOf(":");
      const pass = idx >= 0 ? decoded.slice(idx + 1) : decoded;
      return constantTimeEqual(pass, expected);
    } catch {
      return false;
    }
  }
  return false;
}

function unauthorizedResponse(isAPI: boolean): Response {
  if (isAPI) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }
  return new Response("Authentication required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="PlacementOps Telemetry", charset="UTF-8"',
      "Cache-Control": "no-store",
    },
  });
}

async function queryStats(env: Env) {
  const [
    summaryRow,
    dailyTrend,
    versionRows,
    platformRows,
    featureRows,
    agyFeatureRows,
    agyStatusRows,
    driveRows,
    driveStatusRows,
    timeViewRows,
    cliRows,
  ] = await Promise.all([
    env.DB.prepare(`
      SELECT
        COUNT(*) AS total_events,
        COUNT(DISTINCT install_id) AS total_installs,
        COUNT(DISTINCT CASE WHEN created_at >= datetime('now', '-1 day') THEN install_id END) AS dau,
        COUNT(DISTINCT CASE WHEN created_at >= datetime('now', '-7 days') THEN install_id END) AS wau,
        COUNT(DISTINCT CASE WHEN created_at >= datetime('now', '-30 days') THEN install_id END) AS mau,
        COUNT(DISTINCT CASE WHEN is_existing_user = 1 THEN install_id END) AS existing_upgraded_installs,
        COUNT(DISTINCT CASE WHEN is_existing_user = 0 THEN install_id END) AS new_installs,
        SUM(CASE WHEN event = 'agent_run' THEN 1 ELSE 0 END) AS total_agy_runs,
        SUM(CASE WHEN event IN ('drive_created','drive_updated','drive_status_changed','drive_deleted') THEN 1 ELSE 0 END) AS total_drive_events,
        SUM(CASE WHEN event = 'resume_compiled' THEN 1 ELSE 0 END) AS total_resumes_compiled,
        ROUND(COALESCE(SUM(CASE WHEN event = 'time_spent' THEN duration_ms ELSE 0 END), 0) / 60000.0, 1) AS total_active_minutes
      FROM events
    `).first(),

    env.DB.prepare(`
      SELECT
        substr(created_at, 1, 10) AS day,
        COUNT(DISTINCT install_id) AS active_installs,
        COUNT(*) AS events
      FROM events
      WHERE created_at >= datetime('now', '-30 days')
      GROUP BY day
      ORDER BY day ASC
    `).all(),

    env.DB.prepare(`
      SELECT
        version,
        COUNT(DISTINCT install_id) AS installs_30d,
        COUNT(DISTINCT CASE WHEN created_at >= datetime('now', '-7 days') THEN install_id END) AS installs_7d,
        COUNT(*) AS events
      FROM events
      WHERE created_at >= datetime('now', '-30 days')
      GROUP BY version
      ORDER BY installs_7d DESC, installs_30d DESC
      LIMIT 15
    `).all(),

    env.DB.prepare(`
      SELECT
        os,
        arch,
        COUNT(DISTINCT install_id) AS installs,
        COUNT(*) AS events
      FROM events
      WHERE created_at >= datetime('now', '-30 days')
      GROUP BY os, arch
      ORDER BY installs DESC
    `).all(),

    env.DB.prepare(`
      SELECT
        event,
        COUNT(*) AS total,
        COUNT(DISTINCT install_id) AS unique_installs
      FROM events
      WHERE created_at >= datetime('now', '-30 days')
      GROUP BY event
      ORDER BY total DESC
    `).all(),

    env.DB.prepare(`
      SELECT
        COALESCE(feature, 'unknown') AS feature,
        COUNT(*) AS runs,
        SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) AS ok_runs,
        SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS error_runs,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_runs,
        SUM(CASE WHEN did_mutate_drive = 1 THEN 1 ELSE 0 END) AS mutated_drive_runs,
        ROUND(AVG(CASE WHEN duration_ms IS NOT NULL THEN duration_ms / 1000.0 END), 1) AS avg_seconds
      FROM events
      WHERE event = 'agent_run' AND created_at >= datetime('now', '-30 days')
      GROUP BY feature
      ORDER BY runs DESC
    `).all(),

    env.DB.prepare(`
      SELECT
        COALESCE(status, 'unknown') AS status,
        COUNT(*) AS count
      FROM events
      WHERE event = 'agent_run' AND created_at >= datetime('now', '-30 days')
      GROUP BY status
    `).all(),

    env.DB.prepare(`
      SELECT
        event,
        COALESCE(source, 'unknown') AS source,
        COUNT(*) AS count
      FROM events
      WHERE event IN ('drive_created','drive_updated','drive_status_changed','drive_deleted')
        AND created_at >= datetime('now', '-30 days')
      GROUP BY event, source
      ORDER BY count DESC
    `).all(),

    env.DB.prepare(`
      SELECT
        COALESCE(status, 'unknown') AS status,
        COUNT(*) AS count
      FROM events
      WHERE event = 'drive_status_changed' AND created_at >= datetime('now', '-30 days')
      GROUP BY status
      ORDER BY count DESC
    `).all(),

    env.DB.prepare(`
      SELECT
        COALESCE(view, 'unknown') AS view,
        ROUND(COALESCE(SUM(duration_ms), 0) / 60000.0, 1) AS active_minutes,
        COUNT(DISTINCT install_id) AS unique_installs
      FROM events
      WHERE event = 'time_spent' AND created_at >= datetime('now', '-30 days')
      GROUP BY view
      ORDER BY active_minutes DESC
    `).all(),

    env.DB.prepare(`
      SELECT
        COALESCE(command, 'unknown') AS command,
        COUNT(*) AS count,
        COUNT(DISTINCT install_id) AS unique_installs
      FROM events
      WHERE event = 'cli_command' AND created_at >= datetime('now', '-30 days')
      GROUP BY command
      ORDER BY count DESC
      LIMIT 15
    `).all(),
  ]);

  return {
    generated_at: new Date().toISOString(),
    window_days: 30,
    summary: summaryRow || {},
    daily_trend: dailyTrend.results || [],
    versions: versionRows.results || [],
    platforms: platformRows.results || [],
    features: featureRows.results || [],
    agy: {
      by_feature: agyFeatureRows.results || [],
      by_status: agyStatusRows.results || [],
    },
    drives: {
      by_event_source: driveRows.results || [],
      status_transitions: driveStatusRows.results || [],
    },
    time_spent_by_view: timeViewRows.results || [],
    cli_commands: cliRows.results || [],
  };
}

function escapeHtml(s: unknown): string {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderRows(rows: Record<string, unknown>[], cols: { key: string; label: string; align?: string }[]): string {
  if (!rows.length) {
    return `<tr><td colspan="${cols.length}" class="empty">No data in last 30 days</td></tr>`;
  }
  return rows
    .map(
      (r) =>
        `<tr>${cols
          .map((c) => `<td class="${c.align === "right" ? "num" : ""}">${escapeHtml(r[c.key] ?? "-")}</td>`)
          .join("")}</tr>`
    )
    .join("");
}

function renderTrendSVG(trend: Record<string, unknown>[]): string {
  if (!trend.length) {
    return `<div class="empty">No activity recorded yet.</div>`;
  }
  const maxVal = Math.max(1, ...trend.map((d) => Number(d.active_installs || 0)));
  const w = 720;
  const h = 140;
  const pad = 12;
  const innerW = w - pad * 2;
  const innerH = h - 32;
  const barW = Math.max(6, Math.floor(innerW / Math.max(1, trend.length)) - 3);

  const bars = trend
    .map((d, i) => {
      const v = Number(d.active_installs || 0);
      const bh = Math.max(2, Math.round((v / maxVal) * innerH));
      const x = pad + i * (innerW / trend.length);
      const y = h - 20 - bh;
      const day = escapeHtml(d.day);
      const ev = escapeHtml(d.events);
      return `<g><title>${day}: ${v} active installs, ${ev} events</title><rect x="${x.toFixed(1)}" y="${y}" width="${barW}" height="${bh}" rx="2" fill="#e4e4e7"/></g>`;
    })
    .join("");

  const firstDay = escapeHtml(trend[0]?.day || "");
  const lastDay = escapeHtml(trend[trend.length - 1]?.day || "");

  return `
    <svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="Daily active installs over last 30 days">
      ${bars}
      <text x="${pad}" y="${h - 4}" fill="#71717a" font-size="10">${firstDay}</text>
      <text x="${w - pad}" y="${h - 4}" fill="#71717a" font-size="10" text-anchor="end">${lastDay} (peak ${maxVal})</text>
    </svg>
  `;
}

function renderDashboardHTML(stats: Awaited<ReturnType<typeof queryStats>>): string {
  const s = stats.summary as Record<string, unknown>;
  const cards = [
    ["Unique Installs", s.total_installs ?? 0, `${s.existing_upgraded_installs ?? 0} upgraded · ${s.new_installs ?? 0} new`],
    ["DAU / WAU / MAU", `${s.dau ?? 0} / ${s.wau ?? 0} / ${s.mau ?? 0}`, "Active unique install_ids"],
    ["agy Runs", s.total_agy_runs ?? 0, "Chat, onboarding & resume AI"],
    ["Drive Events", s.total_drive_events ?? 0, "Created, updated, status changes"],
    ["Resumes Compiled", s.total_resumes_compiled ?? 0, "Typst PDF compilations saved"],
    ["Active UI Minutes", s.total_active_minutes ?? 0, "Coarse active dashboard time"],
  ];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>PlacementOps Telemetry</title>
<style>
  :root { color-scheme: dark; --bg:#09090b; --card:#111114; --border:#27272a; --ink:#fafafa; --muted:#a1a1aa; }
  * { box-sizing: border-box; }
  body { margin:0; font: 13px/1.5 ui-sans-serif, system-ui, -apple-system, sans-serif; background:var(--bg); color:var(--ink); padding:24px; }
  .wrap { max-width: 1120px; margin: 0 auto; }
  header { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:baseline; gap:12px; margin-bottom:20px; border-bottom:1px solid var(--border); padding-bottom:14px; }
  h1 { margin:0; font-size:18px; letter-spacing:-0.02em; }
  .sub { color:var(--muted); font-size:12px; }
  .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap:12px; margin-bottom:20px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:14px; }
  .label { color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:0.04em; }
  .val { font-size:22px; font-weight:600; margin-top:4px; font-variant-numeric: tabular-nums; }
  .hint { color:var(--muted); font-size:11px; margin-top:2px; }
  .panels { display:grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap:14px; margin-top:14px; }
  h2 { margin:0 0 10px 0; font-size:13px; color:#e4e4e7; }
  table { width:100%; border-collapse:collapse; font-size:12px; }
  th, td { text-align:left; padding:6px 8px; border-bottom:1px solid #1e1e22; }
  th { color:var(--muted); font-weight:500; font-size:11px; }
  td.num, th.num { text-align:right; font-variant-numeric: tabular-nums; }
  .empty { color:var(--muted); text-align:center; padding:16px; }
  .chart { width:100%; height:auto; display:block; }
  a { color:#d4d4d8; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>PlacementOps Anonymous Telemetry</h1>
      <div class="sub">Zero PII · Cloudflare Worker + D1 · Last 30 days · Generated ${escapeHtml(stats.generated_at)}</div>
    </div>
    <div class="sub"><a href="/api/stats">JSON API (/api/stats)</a></div>
  </header>

  <div class="grid">
    ${cards
      .map(
        ([label, val, hint]) => `
      <div class="card">
        <div class="label">${escapeHtml(label)}</div>
        <div class="val">${escapeHtml(val)}</div>
        <div class="hint">${escapeHtml(hint)}</div>
      </div>`
      )
      .join("")}
  </div>

  <div class="card">
    <h2>Daily Active Installs (30d)</h2>
    ${renderTrendSVG(stats.daily_trend)}
  </div>

  <div class="panels">
    <div class="card">
      <h2>agy Usage by Feature (30d)</h2>
      <table>
        <thead><tr><th>Feature</th><th class="num">Runs</th><th class="num">OK</th><th class="num">Err</th><th class="num">Mutated</th><th class="num">Avg s</th></tr></thead>
        <tbody>${renderRows(stats.agy.by_feature, [
          { key: "feature", label: "Feature" },
          { key: "runs", label: "Runs", align: "right" },
          { key: "ok_runs", label: "OK", align: "right" },
          { key: "error_runs", label: "Err", align: "right" },
          { key: "mutated_drive_runs", label: "Mutated", align: "right" },
          { key: "avg_seconds", label: "Avg s", align: "right" },
        ])}</tbody>
      </table>
    </div>

    <div class="card">
      <h2>Drive Usage & Funnel Transitions (30d)</h2>
      <table>
        <thead><tr><th>Action</th><th>Source</th><th class="num">Count</th></tr></thead>
        <tbody>${renderRows(stats.drives.by_event_source, [
          { key: "event", label: "Action" },
          { key: "source", label: "Source" },
          { key: "count", label: "Count", align: "right" },
        ])}</tbody>
      </table>
      <h2 style="margin-top:14px">Status Changes</h2>
      <table>
        <thead><tr><th>New Status</th><th class="num">Count</th></tr></thead>
        <tbody>${renderRows(stats.drives.status_transitions, [
          { key: "status", label: "Status" },
          { key: "count", label: "Count", align: "right" },
        ])}</tbody>
      </table>
    </div>

    <div class="card">
      <h2>Active Time Spent by View (30d)</h2>
      <table>
        <thead><tr><th>View</th><th class="num">Minutes</th><th class="num">Installs</th></tr></thead>
        <tbody>${renderRows(stats.time_spent_by_view, [
          { key: "view", label: "View" },
          { key: "active_minutes", label: "Minutes", align: "right" },
          { key: "unique_installs", label: "Installs", align: "right" },
        ])}</tbody>
      </table>
    </div>

    <div class="card">
      <h2>Version Adoption (RAN-GAN/placementOps)</h2>
      <table>
        <thead><tr><th>Version</th><th class="num">7d Installs</th><th class="num">30d Installs</th><th class="num">Events</th></tr></thead>
        <tbody>${renderRows(stats.versions, [
          { key: "version", label: "Version" },
          { key: "installs_7d", label: "7d", align: "right" },
          { key: "installs_30d", label: "30d", align: "right" },
          { key: "events", label: "Events", align: "right" },
        ])}</tbody>
      </table>
    </div>

    <div class="card">
      <h2>OS / Architecture (30d)</h2>
      <table>
        <thead><tr><th>OS</th><th>Arch</th><th class="num">Installs</th><th class="num">Events</th></tr></thead>
        <tbody>${renderRows(stats.platforms, [
          { key: "os", label: "OS" },
          { key: "arch", label: "Arch" },
          { key: "installs", label: "Installs", align: "right" },
          { key: "events", label: "Events", align: "right" },
        ])}</tbody>
      </table>
    </div>

    <div class="card">
      <h2>Feature Events & CLI Subcommands (30d)</h2>
      <table>
        <thead><tr><th>Event</th><th class="num">Total</th><th class="num">Installs</th></tr></thead>
        <tbody>${renderRows(stats.features, [
          { key: "event", label: "Event" },
          { key: "total", label: "Total", align: "right" },
          { key: "unique_installs", label: "Installs", align: "right" },
        ])}</tbody>
      </table>
      <h2 style="margin-top:14px">Top CLI Commands</h2>
      <table>
        <thead><tr><th>Command</th><th class="num">Runs</th><th class="num">Installs</th></tr></thead>
        <tbody>${renderRows(stats.cli_commands, [
          { key: "command", label: "Command" },
          { key: "count", label: "Runs", align: "right" },
          { key: "unique_installs", label: "Installs", align: "right" },
        ])}</tbody>
      </table>
    </div>
  </div>
</div>
</body>
</html>`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/v1/event") {
      return handleIngest(request, env);
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({ ok: true });
    }

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/api/stats")) {
      const isAPI = url.pathname === "/api/stats";
      if (!(env.DASHBOARD_PASSWORD || "").trim()) {
        return jsonResponse({ error: "DASHBOARD_PASSWORD secret is not configured" }, 503);
      }
      if (!(await isAuthorized(request, env))) {
        return unauthorizedResponse(isAPI);
      }
      const stats = await queryStats(env);
      if (isAPI) {
        return jsonResponse(stats);
      }
      return new Response(renderDashboardHTML(stats), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    return jsonResponse({ error: "not found" }, 404);
  },

  async scheduled(_event: unknown, env: Env): Promise<void> {
    await env.DB.prepare("DELETE FROM events WHERE created_at < datetime('now', '-180 days')").run();
  },
};
