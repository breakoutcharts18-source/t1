# T1 Cloudflare Worker Deployment Guide — Engineering V4

**Target Worker:** `yahoo-proxy.breakoutcharts18.workers.dev`  
**Source File:** `workers/yahoo-proxy/worker.js` (13,134 B) + `workers/yahoo-proxy/wrangler.toml`  
**Local Harness:** `scripts/test_yahoo_proxy.mjs` (**4/4 PASS**)  
**Status:** Prepared locally — **NOT deployed to Cloudflare.** Requires explicit owner approval before making live changes or adding secrets.

---

## 1. Current Production Defect

`GET https://yahoo-proxy.breakoutcharts18.workers.dev/health`, `/`, and `/?symbols=...` currently return:
```text
HTTP 400 Bad request (text/plain, ~147 ms)
```
Root cause: the legacy Worker code is still deployed; `workers/yahoo-proxy/worker.js` from `engineering/production-reliability` has not yet been published.

---

## 2. What the Replacement Worker Guarantees

Verified locally via `node scripts/test_yahoo_proxy.mjs` (`4/4 PASS`):
- **Endpoint routing:** `/health`, `/spark?symbols=...`, and `/` compatibility handling with explicit JSON errors.
- **CORS:** Restricted allowlist with `X-Content-Type-Options: nosniff`.
- **Indian-market symbol validation:** Validates `.NS` / `.BO` equities + 5 allowlisted indices (`^NSEI`, `^CNXMIDCAP`, `^CNXSCAP`, `^BSESN`, `^NSEBANK`), rejects arbitrary tickers / injection patterns.
- **Query limits:** Caps batch symbol counts to prevent abuse and stay inside Cloudflare Worker CPU/subrequest budgets.
- **Caching & negative caching:** Canonical cache key (`/` normalization) + short positive TTL + negative caching on upstream errors to prevent hammering Yahoo.
- **Rate-limit & error sanitization:** Maps upstream `429`/5xx cleanly with no leaked stack traces, tokens, or upstream cookies.
- **NSE session & calendar gating:** Includes 2026–2027 NSE holidays + `2026-02-01` budget Sunday session.
- **Honest freshness metadata:** Emits exchange timestamps, ingestion timestamps, and `delayed` / `stale` metadata.
- **Optional `scheduled()` Cron Trigger:** Safe **no-op** unless `env.GH_DISPATCH_TOKEN` is configured. Never throws headers/tokens out of `scheduled()`.

---

## 3. Deployment Steps (Execute Only After Owner Approval)

### Option A — Cloudflare Dashboard (No CLI Required)
1. Sign in to Cloudflare Dashboard → **Workers & Pages** → select **`yahoo-proxy`**.
2. Click **Edit code**, replace the entire file with `workers/yahoo-proxy/worker.js`, and click **Deploy**.
3. Save the previous deployment version ID shown under **Deployments** for instant rollback.

### Option B — Wrangler CLI
```bash
cd workers/yahoo-proxy
npx wrangler whoami          # confirm account owns breakoutcharts18 workers subdomain
npx wrangler deploy          # publishes worker.js per wrangler.toml
```

### Post-Deploy Smoke Checks
```bash
curl -i "https://yahoo-proxy.breakoutcharts18.workers.dev/health"
curl -i "https://yahoo-proxy.breakoutcharts18.workers.dev/spark?symbols=^NSEI,RELIANCE.NS"
node scripts/health_check.mjs --live --json /tmp/post-deploy-health.json
```
Expected: `/health` returns `HTTP 200 JSON`; `/spark` returns `HTTP 200 JSON` with exchange timestamps and `delayed` caveat; invalid symbol returns sanitized `HTTP 400 JSON` (not legacy `text/plain`).

---

## 4. Optional Cron Trigger Setup (Fixes GitHub Actions Morning Omissions)

Only configure if you want deterministic `workflow_dispatch` triggers during NSE market hours:

1. **Create a dedicated fine-grained GitHub PAT:**
   - Resource owner: `breakoutcharts18-source`
   - Repository access: **Only `t1`**
   - Permissions: **Actions → Read and write** (NO `contents`, NO `secrets`, NO `administration`, NO `pull_requests`)
   - Expiration: 90 days (set calendar reminder for rotation).
2. **Store as encrypted Cloudflare secret (never in `wrangler.toml`, source code, or git):**
   ```bash
   cd workers/yahoo-proxy
   npx wrangler secret put GH_DISPATCH_TOKEN
   ```
3. **Add Cron Trigger in Dashboard or `wrangler.toml`:**
   - Schedule: `*/15 3-10 * * 1-5` (UTC; `09:00–16:15 IST`, Mon–Fri).
   - `worker.js` gates execution strictly on NSE market hours (`09:10–15:40 IST`) and 2026–2027 holiday calendar before dispatching `live-quotes.yml` / `intraday.yml`.
4. **Expected free-tier usage:** ~30–32 Worker invocations/day (~700/month out of **100,000/day** free limit — <0.1% usage).
5. **Duplicate prevention & failure recovery:** GitHub workflows carry `concurrency:` groups (`cancel-in-progress: false`); failed dispatches are silently retried on the next 15-min tick without throwing secrets into logs.
6. **Disable instantly:** Delete `GH_DISPATCH_TOKEN` secret or remove the Cron Trigger; `scheduled()` immediately reverts to a safe no-op.

---

## 5. Rollback

Cloudflare Dashboard → `yahoo-proxy` → **Deployments** → **Rollback** to the recorded prior version ID (takes <10 seconds). Note: rolling back restores the legacy HTTP 400 proxy, so use only if a new defect occurs.
