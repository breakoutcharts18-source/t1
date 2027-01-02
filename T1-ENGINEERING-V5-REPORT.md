# T1 Engineering V5 — Production Activation & Automation Reliability Report

**Date:** 2027-01-02 (Saturday; NSE closed, next session `2027-01-04`)  
**Branch:** `engineering/production-reliability`  
**Base (`origin/main`):** `a95845b` ("Prefer Yahoo for intraday candles")  
**Draft Pull Request:** https://github.com/breakoutcharts18-source/t1/pull/99 (**DRAFT — NOT merged, NOT deployed to production**)  
**Protected Paths Diff (`alpha/ studies/ validation/ research/ data/ T1-CONTROL* T1-RESEARCH*`):** **Empty (0 files touched). PR #97 untouched.**

---

## 1. Commit Inventory (`origin/main..HEAD`)

| # | Commit | Summary |
|---|---|---|
| 1 | `9994325` | V1: 25 production reliability fixes + regression tests |
| 2 | `e8df16a` | V1: Production audit, screener map, Telegram & handover reports |
| 3 | `375981d` | V2: Data observability, Telegram BUY non-suppression, mobile UI, caching & screener bugs |
| 4 | `42966b1` | V2: Production readiness, parity, Telegram, data, security & release deliverables |
| 5 | `5bac521` | V3: Yahoo intraday UA `429` fix, Worker harness/cron, retired test, release gates |
| 6 | `6f47ea0` | V3: HTML reports, private-backend migration plan, release checklist, V3 evidence |
| 7 | `c159840` | V4: Lazy-hydrate collapsed pre-trade drawers & paginate Swing Lab leaderboard |
| 8 | `f4a531d` | V4: Isolated private-backend prototype, ops dashboard generator, AME-03 contract |
| 9 | `5cb5ab6` | V4: Release candidate reports, automation/provider audits, V4 evidence zip |
| 10 | `3a5446c` | **V5:** Reconciled PR #76 manifest test (`nse-pages.yml`) + Worker cron dedupe, `503` retry, latency telemetry & future-quote rejection |
| 11 | `539f07a` | **V5:** `--mode public-thin` zero-IP client bundle (`0.30 MB`, `phase2_client_modules=0`), projection server, thin adapter & disabled-by-default AME-03 adapter |

---

## 2. Status Matrix — Strict Separation of Acceptance Stages

### Implemented (Committed on `engineering/production-reliability`)
- **PR #70 & PR #76 reconciliation:** Verified PR #70 (`attemptKey`, lazy `fundamentals_runtime.js`, shared `company_encyclopedia.js` loaders, `test_eod_client_sync_level.cjs` assertions) and PR #76 (`allowedSources` superset in `eod_client.js`) were already covered. Imported `scripts/test_eod_client_manifest.cjs` (covering `'GitHub-published EOD mirror'`, `'Public NSE-report mirror fallback'`, and `'NSE official archive'`) and wired it into `.github/workflows/nse-pages.yml`.
- **Cloudflare Worker V5 hardening (`workers/yahoo-proxy/worker.js` + `wrangler.toml`):** Added `latencyMs` & `upstreamHosts` reporting, future-dated quote rejection (`ts > nowSec + 60`), in-Worker 5-minute Cache API cron idempotency dedupe (`cron-dedupe.internal`), bounded 1-retry on GitHub `429`/5xx dispatch, and commented `[triggers]` in `wrangler.toml` (safe no-op until `GH_DISPATCH_TOKEN` secret exists).
- **Private-backend deployment-ready architecture:** `scripts/core/public_projection_adapter.js` (ETag `304`, auth hook, restricted-key leak rejection, stale fallback), `scripts/private_backend_server.mjs` (CORS allowlist, `nosniff`, timing-safe bearer auth on `/internal/reload`, `ETag` `304`), and opt-in `scripts/build_app.mjs --mode public-thin` (default `--mode eod` and `--mode personal` untouched for zero-risk rollback).
- **AME-03 integration adapter (`scripts/ame_adapter.mjs`):** Validates all 12 schemas against `T1-AME-INTEGRATION-CONTRACT.json`, disabled by default (`AME_ENABLED=false`), rejects `isFixture: true`, `EXPERIMENTAL_UNCERTIFICATED`, `stale`/`unavailable`, non-`publicSafe` executions, non-monotonic EMA stops, and reopened `2024–2026` holdout.
- **`nse-pages.yml` `action_required` root cause diagnosed:** Runs `53189708972` (`a95845b`) and `53185332248` (`10e6dcb`) had `jobs: []`, `event: push`, `actor: breakoutcharts18-source`, and **`Co-authored-by: copilot-swe-agent[bot]`**. Subsequent `schedule` run `53279155131` on the exact same SHA `a95845b` completed **`success`** (`09:34:59Z → 09:41:40Z`), triggering `intraday` (`53279846865`) and `paper` (`53279846779`) cleanly.

### Regression-Tested (Zero Weakened Assertions)
- `node scripts/test_eod_client_manifest.cjs` — **PASS** (PR #76 reconciled)
- `node scripts/test_eod_client_sync_level.cjs` — **PASS** (PR #70 verified)
- `node scripts/test_fundamentals_sources.cjs` — **PASS**
- `node --test scripts/test_yahoo_proxy.mjs` — **5/5 PASS** (incl. cron dedupe, `503` retry, future-quote drop, `latencyMs`)
- `node --test scripts/test_private_backend.mjs` — **2/2 PASS** (`403` origin, `401` auth, `304` ETag, leak guard + stale fallback)
- `node --test scripts/test_ame_adapter.mjs` — **3/3 PASS** (12/12 fixtures, production gates, holdout guard)
- `node --test scripts/test_telegram_validation.mjs` — **4/4 PASS (isolated mocks only; `liveTelegramCalls: 0`)**
- `node scripts/release_gate.mjs --json evidence/v5/release_gate.json` — **14/14 PASS**
- `python3 scripts/test_terminal_ui.py` (`--mode personal`) — **PASS 390 / PASS 1440** (191 mobile / 205 desktop controls)

### Staging-Verified
- **Full EOD staging (`--mode eod`):** `scripts/browser_matrix.py` **`42/42 PASS`** (`maxDOM=6,289`, down from V3 `7,905`; `maxLS=2,906,953 B`; `0` 404s, `0` pageErrors, `0px` overflow, mobile `dockGap=6px`). Bundle audit: `PASS` (`files=64, assets=3.37MB, forbidden=0, secrets=0, placeholders=0, phase2_client_modules=12`).
- **Zero-IP thin public staging (`--mode public-thin`):** `scripts/check_public_bundle.mjs` **`PASS`** (`files=9, assets=0.30MB`, core JS **`4.8 KB`**, **`phase2_client_modules=0`**, `secrets=0`). Projection parity: `5,484,121 → 409,747 B` (**−92.5%**), **`0` leaked restricted keys**, `parity=true`. Chromium desktop & mobile (`evidence/v5/thin_browser_check.json`): `257` DOM nodes, `4/4` KPIs, `30` radar rows, `3` swing signals, `0` errors, `0px` overflow.
- **Ops monitoring dashboard:** `evidence/v5/ops-dashboard.html` generated against live V5 health snapshot (`evidence/v5/ops_health_summary.json`).

### Deployed
- **Draft PR #99 opened** (`engineering/production-reliability` → `main`): https://github.com/breakoutcharts18-source/t1/pull/99.
- **NOT merged to `main`**, **NOT deployed to GitHub Pages**, **NOT deployed to Cloudflare Workers**, **NO `t1-private` repo created**, **NO live Telegram messages sent**.

### Live-Verified (`evidence/v5/live_health_check.json`, `2027-01-02T09:57Z`)
- `radar`: `HTTP 200`, `92 ms`, `2027-01-01`, age `0.33h` (**OK**)
- `swinglab`: `HTTP 200`, `54 ms`, `2027-01-01`, age `0.32h` (**OK**)
- `daily_picks`: `HTTP 200`, `59 ms`, `2027-01-01`, age `0.29h` (**OK**)
- `nse_health`: `HTTP 200`, `165 ms`, `2027-01-01`, age `0.35h` (**OK**)
- `data_quality`: `HTTP 200`, `124 ms` (**DEGRADED**)
- `live_quotes`: `HTTP 200`, `54 ms`, `2026-12-28`, age **`124.58h`** (**DEGRADED / STALE**)
- `intraday`: `HTTP 200`, `165 ms`, `2026-12-31`, age **`42.23h`** (**DEGRADED / LAGS `radar`**)
- `yahoo_proxy`: **`HTTP 400` (`Bad request`)**, `120 ms` (**FAIL**)

*(Note: one-minute alert reliability has NOT been measured or claimed during an active trading session.)*

### Blocked (External Auth / Owner Approval Required)
1. **Merge PR #99 → `main`** (resolves `eod-auto-sync.yml` silent `JSONDecodeError` run `53268067807` + ships V1–V5 reliability fixes). Awaiting owner approval.
2. **Deploy `workers/yahoo-proxy/worker.js` to Cloudflare** (no `wrangler` binary or `CLOUDFLARE_API_TOKEN` in VM). Fixes live `HTTP 400`.
3. **Configure optional Cron Trigger + `GH_DISPATCH_TOKEN` secret** (Actions R/W on `t1` only) to cure GitHub Actions' UTC morning `schedule` omissions (`start_lag=0s`).
4. **Controlled live Telegram validation** (no `TELEGRAM_BOT_TOKEN` in VM; awaiting owner approval for private test chat / smoke message).
5. **Create private backend repo / hosting cutover** (`t1-private`) before replacing default `--mode eod` with `--mode public-thin`.
6. **Separate research workspace handoff:** `evidence/v4/bhavcopy_2022_03_07_recovery_proof.json` (`1,653` EQ syms, 0 mismatches) and `T1-AME-INTEGRATION-CONTRACT.json` ready; consumed `2024–2026` holdout untouched.

---

## 3. Exact Merge & Rollback Procedure

### Merge (After Owner Approves PR #99)
1. Confirm PR #99 CI checks pass and close/note superseded PR #70 & PR #76 (preserve PR #97 untouched).
2. Merge via **Create a merge commit** (not squash, preserving atomic revertible commits) on `main`.
3. Verify `nse-pages.yml` deploys `main` cleanly and run `node scripts/health_check.mjs --live`.
4. Deploy `workers/yahoo-proxy/worker.js` per `T1-CLOUDFLARE-DEPLOYMENT-GUIDE.md`.

### Rollback (<5 minutes)
- **Pages / `main`:** `git revert -m 1 <merge_sha> && git push origin main` (last known-good `main`: `a95845b`).
- **Cloudflare Worker:** Dashboard → `yahoo-proxy` → Deployments → Rollback (or delete `GH_DISPATCH_TOKEN` to disable cron independently).
- **Thin backend cutover (future):** Keep `--mode eod` intact; switching `nse-pages.yml` back from `--mode public-thin` to `--mode eod` rolls back in one commit.
- **Full runbook:** `T1-ROLLBACK-PLAN.md`.
