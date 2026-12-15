# PlacementOps Telemetry (Cloudflare Workers + D1 Free Tier)

100% free-tier Cloudflare Worker + D1 ingestion endpoint and password-protected dashboard for anonymous PlacementOps usage telemetry.

## What It Uses (All Free Tier)
- **Cloudflare Workers** (100,000 requests/day free, Cron Trigger free)
- **Cloudflare D1** (5M reads/day, 100k writes/day, 5 GB storage free)
- Zero paid bindings (no Workers Analytics Engine, Durable Objects, R2, or KV required)

## Setup & Deploy (via Wrangler)

1. Authenticate Wrangler (once):
   ```bash
   npx wrangler login
   ```

2. Create the D1 database:
   ```bash
   cd telemetry
   npx wrangler d1 create placementops-telemetry
   ```
   Copy the `database_id` UUID printed by Wrangler into `telemetry/wrangler.toml`.

3. Apply the SQL schema migration:
   ```bash
   npx wrangler d1 migrations apply placementops-telemetry --remote
   ```

4. Deploy the Worker:
   ```bash
   npx wrangler deploy
   ```
   Wrangler prints your live URL (e.g. `https://placementops-telemetry.<subdomain>.workers.dev`).

5. Set the dashboard password secret:
   ```bash
   npx wrangler secret put DASHBOARD_PASSWORD
   ```

6. Point PlacementOps release builds at your endpoint:
   ```bash
   make release TELEMETRY_URL=https://placementops-telemetry.pradeepmojo1708.workers.dev/v1/event
   ```
   The production endpoint (`https://placementops-telemetry.pradeepmojo1708.workers.dev/v1/event`)
   is the default in `internal/telemetry/telemetry.go` (`DefaultTelemetryEndpoint`) and the
   `Makefile`. Installers and existing installations persist it in `config.json`
   (`telemetry_endpoint`) only when no endpoint is already configured; custom endpoints and
   telemetry opt-outs are preserved. `PLACEMENT_TELEMETRY_URL` still overrides everything at
   runtime, and `placement telemetry configure` runs the same idempotent migration.

## Local Testing

```bash
cd telemetry
npx wrangler d1 migrations apply placementops-telemetry --local
DASHBOARD_PASSWORD=devpass npx wrangler dev --var DASHBOARD_PASSWORD:devpass
```
Then open `http://127.0.0.1:8787/` (Basic Auth password: `devpass`).
