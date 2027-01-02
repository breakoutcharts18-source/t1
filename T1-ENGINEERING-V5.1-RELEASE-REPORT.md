# T1 Engineering V5.1 — Controlled Production Activation Report

**Date:** 2027-01-02T10:13Z (15:43 IST, Saturday; NSE closed, next session `2027-01-04`)  
**Merge Commit on `main`:** `a0a9836c23d49ad8c900656712d8136da0691340` (`PR #99`, merged at `2027-01-02T10:05:11Z` via merge commit preserving all 12 atomic commits)  
**Prior Safe `main` Commit (Rollback Target):** `a95845bd1b9a7a56b3f52add0ba19115e388569e`  
**Live Production URL:** https://breakoutcharts18-source.github.io/t1/  
**Verified Live Build Version:** `c2c895e9b1` (`app.9c369e57d5.css`, `app-core.d2089523c4.js`)

---

## 1. Release Gate & Merge Verification

| Step | Result | Evidence |
|---|---|---|
| Fetch latest `origin/main` | `0` behind, `12` ahead (`headRefOid = 185ab322428a07b98b6acd405d2de87d77a27311`) | `git rev-list` |
| Protected research / holdout diff (`alpha/`, `studies/`, `validation/`, `research/`, `data/`, `T1-CONTROL*`, `T1-RESEARCH*`) | **Empty (0 files touched)** | `git diff --name-only` |
| PR #99 CI: `NSE health and Pages / test` (`53281604220`) | **SUCCESS** (5m24s, incl. Playwright E2E smoke gate & BRSR/EPS validation) | Actions run `53281604220` |
| PR #99 CI: `Intraday pivot scans / verify` (`53281604138`) | **SUCCESS** | Actions run `53281604138` |
| PR #99 CI: `T1 private paper trades / verify` (`53281604089`) | **SUCCESS** | Actions run `53281604089` |
| PR #99 marked ready & merged (`--merge`) | **MERGED** (`a0a9836c23d49ad8c900656712d8136da0691340`) | `gh pr view 99` |
| PR #70 closed (superseded) | **CLOSED** with factual comment citing `fundamentals_runtime.js`, `company_encyclopedia.js`, `eod_client.js`, `test_eod_client_sync_level.cjs` | `gh pr close 70` |
| PR #76 closed (superseded) | **CLOSED** with factual comment citing `allowedSources` superset & reconciled `test_eod_client_manifest.cjs` | `gh pr close 76` |
| PR #97 (`research/phase01-local`, Draft) | **OPEN & UNTOUCHED** | `gh pr view 97` |

---

## 2. Production Deployment & Workflow Run IDs (`a0a9836`)

| Run ID | Workflow | Event | Status / Conclusion |
|---|---|---|---|
| `53282247581` | `NSE health and Pages` | `push` (`a0a9836`) | **`completed / success`** (6m27s; published live Pages `c2c895e9b1`) |
| `53282247544` | `T1 private paper trades` | `push` (`a0a9836`) | **`completed / success`** (`10:05:13Z → 10:05:33Z`) |
| `53282949136` | `T1 private paper trades` | `workflow_run` (`a0a9836`) | **`completed / success`** |
| `53282949150` | `Intraday pivot scans` | `workflow_run` (`a0a9836`) | `in_progress` at `10:12:56Z` (triggered cleanly, zero `action_required`) |

GitHub Pages API: `status = "built"`, `source = main:/`.

---

## 3. Post-Deployment Live Verification

### Live 21×2 Route Verification (`evidence/v5.1/live_production_matrix.json`)
- **Result:** **`42/42 PASS`** against live `https://breakoutcharts18-source.github.io/t1/` (`0` 404s, `0` JS page errors, `0px` horizontal overflow).
- **Peak DOM across all live routes:** **`6,289`** (down from V3's **`7,905`**).
- **Live Swing Lab (`#swinglab`, desktop & mobile):** **`5,195` DOM nodes**, **`lazyDrawers: 2`**, **`boardToggle: 1`**, `ovf: 0`, `buildVer: "c2c895e9b1"`.
- **Live Mobile Scan (`#scan`, 390×844):** **`dockGapPx: 6`**, `ovf: 0`, zero overlap with bottom nav bar.

### Live Data Freshness & Health (`evidence/v5.1/post_deploy_health.json`, `2027-01-02T10:12Z`)
- **`radar`:** `HTTP 200`, `354 ms`, `2027-01-01`, age `0.08h` (**OK**)
- **`swinglab`:** `HTTP 200`, `157 ms`, `2027-01-01`, age `0.06h` (**OK**)
- **`daily_picks`:** `HTTP 200`, `189 ms`, `2027-01-01`, age `0.03h` (**OK**)
- **`nse_health`:** `HTTP 200`, `116 ms`, `2027-01-01`, age `0.10h` (**OK**)
- **`data_quality`:** `HTTP 200`, `131 ms` — **NOW HONESTLY SURFACES `"stale": 2`**, `"overall_status": "attention"`, `"healthy": 6`, `"partial": 13`, `"unavailable": 0`, `"last_verified_close": "2027-01-01"` (`evidence/v5.1/live_data_quality.json`; previously masked as `"stale": 0` before PR #99!).
- **`live_quotes`:** `HTTP 200`, `76 ms`, `2026-12-28`, age **`124.83h`** (**DEGRADED / STALE** — awaits Monday session + Cloudflare Cron Trigger).
- **`intraday`:** `HTTP 200`, `95 ms`, `2026-12-31`, age **`42.48h`** (**DEGRADED / lags `radar`** — awaits Monday session + Cloudflare Cron Trigger).
- **`yahoo_proxy`:** **`HTTP 400`** (`Bad request`), `123 ms` (**FAIL** — legacy Worker still deployed until owner pushes `workers/yahoo-proxy/worker.js`).

---

## 4. Safeguards Maintained
- **`--mode public-thin` NOT activated** — live site remains on default `--mode eod` (`c2c895e9b1`).
- **`AME_ENABLED` remains `false`** — zero experimental strategy decisions active in production.
- **Zero broker orders**, **zero paid services purchased**, **zero live Telegram messages sent**.
- **Consumed `2024–2026` holdout and PR #97 untouched.**

---

## 5. Pending Owner Actions (External Auth / Approval Required)
1. **Deploy `workers/yahoo-proxy/worker.js` to Cloudflare** + add least-privilege **`GH_DISPATCH_TOKEN`** (`Actions: Read and write` on `t1` only) + enable Cron Triggers (`T1-WORKER-AND-CRON-ACTIVATION.md`).
2. **Approve Telegram smoke test** (proposed single clearly labelled notice in `T1-WORKER-AND-CRON-ACTIVATION.md` §4 — or supply a private test chat ID first).
3. **Verify `eod-auto-sync.yml` next run** (confirms `FIX-01` eliminates silent `JSONDecodeError` previously seen in `53268067807`).
4. **Verify Monday `2027-01-04` (`09:15–15:30 IST`) live cadence** once Cloudflare Worker + Cron Trigger are active; do not claim one-minute alert reliability prior to live measurement.

---

## 6. Rollback Procedure (<5 Minutes)
- **Production code & GitHub Pages:** `git revert -m 1 a0a9836c23d49ad8c900656712d8136da0691340 && git push origin main` (restores `a95845b`; never force-push `main`).
- **Cloudflare Worker (after deploy):** Dashboard → `yahoo-proxy` → **Deployments** → **Rollback** to saved prior version ID (or delete `GH_DISPATCH_TOKEN` to disable Cron Trigger independently).
- **Telegram kill switch:** Disable workflow in GitHub Actions UI or clear Telegram flag.
- **Data branches (`paper-data`, `live-data`, `intraday-data`):** Never force-push; append/revert cleanly.
