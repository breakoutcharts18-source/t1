# T1 Production Release Candidate — Engineering V4

**Date:** 2027-01-02 (Saturday, NSE closed; next session 2027-01-04)  
**Branch:** `engineering/production-reliability`  
**Base (`origin/main`):** `a95845b` ("Prefer Yahoo for intraday candles")  
**Status:** Release candidate prepared locally — **NOT pushed, NO PR opened, NOT merged, NOT deployed.**

---

## 1. Branch Scope & Protected Research Safeguards

- **Pre-V4 diff (`origin/main..6f47ea0`):** `94 files changed, 4076 insertions(+), 219 deletions(-)` across V1 (`9994325`, `e8df16a`), V2 (`375981d`, `42966b1`), and V3 (`5bac521`, `6f47ea0`).
- **V4 code changes (kept minimal & independently reversible):**
  1. `scripts/entry_monitor.js` — bounded `lazyDrawerBuilders` Map + lazy `<details>` hydration (`waitUntriggered` >18, `watchlist` >12, `rejected` >6) with delegated click handling to `onOpenStock`. Zero rule or threshold changes.
  2. `scripts/swing_lab_view.js` — `state.showAllBoard` toggle defaulting leaderboard view to top 20 with button to show top 60. Zero calculation changes.
  3. Isolated V4 tools & contracts (do **not** alter `scripts/build_app.mjs` or production deployment paths): `scripts/private_backend_prototype.mjs`, `scripts/generate_ops_dashboard.mjs`, `T1-AME-INTEGRATION-CONTRACT.json`.
- **Protected-path diff check (`git diff --name-only origin/main..HEAD -- alpha/ studies/ validation/ research/ data/ T1-CONTROL* T1-RESEARCH*`):** **Empty (0 files touched).**
- **Strategy & holdout integrity:** Zero modifications to screener thresholds, frozen strategy registries, AME research, historical validation outputs, consumed 2024–2026 holdout, or private paper-trading records (`paper-data`, `live-data`, `intraday-data`).

---

## 2. Open Pull Request Overlap Check

| PR | Branch | Status | Overlap with `engineering/production-reliability` | Handling |
|---|---|---|---|---|
| **#97** | `research/phase01-local` | Draft (`2026-12-31`) | None — separate local AME/research workspace | **Untouched** |
| **#78** | `feature/my-screens` | Draft (`2026-12-27`) | Check before future merge | Do not auto-merge |
| **#76** | `fix/sync-manifest-provenance-contract` | Open (`2026-12-25`) | `.github/workflows/nse-pages.yml`, `scripts/eod_client.js`, `scripts/test_eod_client_manifest.cjs` | Resolve before merging #76 or this RC |
| **#70** | `perf/lazy-company-data-startup` | Open (`2026-12-25`) | `.github/workflows/nse-pages.yml`, `scripts/apply_live_fundamentals.py`, `scripts/audit_production_html.py`, `scripts/company_encyclopedia.js`, `scripts/eod_client.js`, `scripts/test_eod_client_sync_level.cjs`, `scripts/test_fundamentals_sources.cjs` | Reconcile `eod_client.js` & `nse-pages.yml` cleanly during merge |

---

## 3. Verification Summary (V4 Re-run)

| Gate / Test | Result | Artifact |
|---|---|---|
| `scripts/release_gate.mjs` | **PASS 14/14** | `evidence/v4/release_gate.json` |
| `scripts/check_public_bundle.mjs` | **PASS** (files=40, assets=3,369,739 B, forbidden=0, secrets=0, placeholders=0) | `evidence/v4/public_bundle_audit.json` |
| `scripts/test_entry_monitor.cjs` | **PASS** | CLI run |
| `scripts/test_swing_lab.cjs` | **PASS** | CLI run |
| `scripts/test_swing_board.cjs` | **PASS 7/7** | CLI run |
| `scripts/test_eod_client_sync_level.cjs` | **PASS** | CLI run |
| `scripts/test_terminal_ui.py` (`--mode personal`) | **PASS 390 / PASS 1440** (191 mobile / 205 desktop controls) | CLI run |
| Full staging browser matrix (21×2) | **PASS 42/42** (`maxDOM=6,289`, down from V3 `7,905`; `0` 404s, `0` pageErrors, `0` overflowX, `dockGap=6px`) | `evidence/v4/browser_matrix_full.json` |
| Swing Lab DOM optimization (before vs after) | **6,145 → 4,159 nodes (−1,986 / −32.3%)**; lazy hydration `0 → 28` cards; modal opens; leaderboard `20 → 60` toggle | `evidence/v4/browser_matrix_before.json`, `evidence/v4/browser_matrix_after.json` |
| `scripts/private_backend_prototype.mjs` | **PASS** (`5,484,121 → 409,747 B`, −92.5%, `projLeaks=0`, `parity=true`) | `evidence/v4/private_backend_prototype_report.json` |
| `scripts/generate_ops_dashboard.mjs` | **PASS** (run 1: `emit=7, deduped=0`; run 2: `emit=0, deduped=7`) | `evidence/v4/ops-dashboard.html`, `evidence/v4/ops_health_summary.json` |
| Live production health check | **FAIL (expected pre-release):** `radar`/`swinglab`/`daily_picks`/`nse_health` OK (`2027-01-01`, <0.15h), `live_quotes` 124.36h stale, `intraday` 42.01h stale, `yahoo_proxy` HTTP 400 | `evidence/v4/live_health_check.json` |

---

## 4. Draft Pull Request Description (Ready for Owner Approval)

> **Title:** `engineering: production reliability release candidate (V1–V4)`  
> **Base:** `main` ← **Head:** `engineering/production-reliability`  
> **DO NOT merge or deploy without owner review.**
>
> ### Material Changes
> - **Data & Sync Hardening:** Fixed silent `eod-auto-sync.yml` truncation bug (`FIX-01`, still failing on `main` run `53268067807`), hardened `nse-pages.yml` (`--live-quotes`/`--intraday` audit inputs, non-404 `universe-history` reset guard, `persist-credentials: false`), hardened `live-quotes.yml` (`env:`, `extraheader`), aligned `fetch_live_yahoo.py` (`--fail-on-provider-error`, `'delayed'` + `delayCaveat`, radar retry), and aligned `intraday_feed.cjs` Yahoo `User-Agent` to resolve observed `429`.
> - **Telegram Reliability (mock-validated only):** Decoupled Alpha/Swing triggers, prevented confirmed BUY suppression by prior `'unknown'`/`'sent'` `TRIGGER` alerts, mapped permanent HTTP 400 to `'rejected'`, added safe `deliverySummary()` logging without private quantities/P&L.
> - **Cloudflare Worker Replacement (not yet deployed):** `workers/yahoo-proxy/worker.js` with 2026–2027 NSE calendar, canonical cache key, 5-index allowlist, negative caching, `nosniff`, optional no-op `scheduled()` Cron Trigger dispatcher, and `scripts/test_yahoo_proxy.mjs` (4/4 PASS).
> - **Frontend Reliability & Performance:** Mobile `#bcMobileSyncDock` spacing (`dockGap=6px`, zero overlap), `pruneOldChartCaches()`, honest `'Public EOD mirror'` labeling, lazy `<details>` hydration in `entry_monitor.js` and top-20 leaderboard toggle in `swing_lab_view.js` (Swing Lab DOM −1,986 nodes / −32.3%).
> - **Screener Bug Fixes (zero threshold changes):** Fixed `aplus_screener.js` ordering, `entry_monitor.js` holiday/expiry/reversal edge cases, `lab_brain.js`, `trade_planner_engine.js`, `portfolio_sim_engine.js`, `swing_lab_engine.js` (`rng[i]>0`), `three_bo_view.js`, and `local-companion/market-lab/app.py` hardening.
> - **Release Engineering & V4 Tooling:** Added `release_gate.mjs`, `check_public_bundle.mjs`, `health_check.mjs`, `browser_matrix.py`, retired `scripts/retired/test_nse_ingest.py`, and isolated `private_backend_prototype.mjs`, `generate_ops_dashboard.mjs`, and `T1-AME-INTEGRATION-CONTRACT.json`.
>
> ### Remaining Risks & Owner Decisions Required
> 1. **External scheduling needed:** Merging alone will NOT cure GitHub Actions' UTC morning `schedule` omissions; owner approval required to enable Cloudflare Cron Trigger (`GH_DISPATCH_TOKEN`) or external scheduler.
> 2. **Cloudflare Worker deploy:** Legacy proxy still returns HTTP 400 until `workers/yahoo-proxy/worker.js` is deployed.
> 3. **Telegram live validation:** Only isolated mocks passed; owner approval required before sending a controlled live check message.
> 4. **Open PR reconciliation:** Rebase/reconcile PR #70 and PR #76 on `eod_client.js` / `nse-pages.yml`. PR #97 remains untouched.
> 5. **Proprietary JS still public:** 12 direct client-side modules + embedded `forward_matches.js` remain exposed until private-backend migration executes (separate project).
> 6. **Rollback:** See `T1-ROLLBACK-PLAN.md` (single `git revert` / redeploy previous Pages commit / revert Worker revision).

---

## 5. Approvals Needed Before Any External Action

- [ ] Push `engineering/production-reliability` to `origin`
- [ ] Open draft PR against `main`
- [ ] Check GitHub Actions `action_required` approval gate on `nse-pages.yml` push runs (`53189708972`, `53185332248`)
- [ ] Deploy `workers/yahoo-proxy/worker.js` (separate guide: `T1-CLOUDFLARE-DEPLOYMENT-GUIDE.md`)
- [ ] Approve optional Cron Trigger secret (`GH_DISPATCH_TOKEN`)
- [ ] Approve controlled live Telegram test (`T1-TELEGRAM-LIVE-VALIDATION-PLAN.md`)
