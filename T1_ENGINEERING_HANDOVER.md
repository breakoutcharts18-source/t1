# T1 Engineering Handover

**Branch:** `engineering/production-reliability`  
**Base Commit (`main`):** `a95845bd1b9a7a56b3f52add0ba19115e388569e`  
**Deployment Status:** **NOT deployed to production.** Awaiting owner review and explicit approval before opening/merging a PR into `main`.  
**Research Isolation:** PR #97 (`research/phase01-local`), `data/edge-history.json`, `alpha/reports/*`, and strategy parameters were untouched.

---

## 1. Ready-to-Review Deliverables
- [T1_PRODUCTION_AUDIT.md](T1_PRODUCTION_AUDIT.md) — Live state snapshot & 16-area forensic findings.
- [T1_ENGINEERING_FIX_LEDGER.md](T1_ENGINEERING_FIX_LEDGER.md) — 25 verified fixes (`FIX-01`..`FIX-25`) with before/after & test links.
- [T1_SCREENER_IMPLEMENTATION_MAP.md](T1_SCREENER_IMPLEMENTATION_MAP.md) — Exact executable rules & cross-repo parity matrix.
- [T1_TELEGRAM_RELIABILITY_REPORT.md](T1_TELEGRAM_RELIABILITY_REPORT.md) — Alert pipeline audit, mock/chart verification & delivery tradeoffs.
- [T1_REGRESSION_RESULTS.md](T1_REGRESSION_RESULTS.md) — Executed test suites, results, and environment notes.

## 2. Production Deployment Readiness

**Assessment:** **Ready for PR review and staged merge into `main`** for the 25 engineering reliability fixes once the owner approves (especially reviewing `FIX-05`'s freshness-over-stale-Yahoo behavior vs `a95845b`). **Not** an all-green resolution of external/infrastructure gaps listed below.

### Safe Next Steps (Require Owner Approval)
1. Review `git diff main..engineering/production-reliability`.
2. Push branch `engineering/production-reliability` and open a PR into `main` (do not push directly to `main`).
3. Verify `NSE health and Pages`, `Intraday pivot scans`, and `T1 private paper trades` PR checks pass.
4. After merging, manually trigger `EOD auto-sync watcher` once to confirm it parses the 2.54 MB `radar.json` cleanly and logs `Expected=... Published=...`.
5. Confirm `NSE Diagnostics` dialog on live site shows `Published EOD archive validated.` (v5.0).

## 3. Unresolved Dependencies & Decisions Required

### Infrastructure / External Scheduling
- **GitHub Actions cron delays (`live-quotes.yml`, `intraday.yml`):** Both scheduled workflows missed virtually all NSE market-hour windows (`09:15–15:30 IST`) from Dec 29–Jan 1, leaving `live-data` stuck on `2026-12-28` and `intraday-data` stuck on `2026-12-31`. Consider an external lightweight cron trigger (e.g., Cloudflare Worker or external scheduler) calling `workflow_dispatch` — GitHub's free cron cannot reliably hit 5–15 min SLAs.
- **Cloudflare Yahoo Proxy (`workers/yahoo-proxy`):** Documented as returning HTTP 400. Redeploy or remove the hardcoded broken endpoint in `live_overlay.js:26` / `yahoo_quotes.js:8`.
- **`edge-history.yml` CI failure:** Fails on `RuntimeError: Missing pinned local bhavcopy for 2022-03-07`. Requires pinning a mirror commit that contains `2022-03-07` (cannot fetch directly from NSE per repo policy).
- **`action_required` push runs:** Commits co-authored by bots pushed straight to `main` (`a95845b`, `10e6dcb`) paused workflows on `action_required`. Use standard PR merges to `main`.
- **Optional CI observability hookup:** `scripts/production_data_audit.py` now supports `--live-quotes <path>` and `--intraday <path>`. Wire fetching `live-data/live-quotes.json` and `intraday-data/intraday.json` in `nse-pages.yml` if you want `data/data-quality.json` on Pages to surface stale overlays automatically.

### Quantitative Research Decisions (Coordinate with Local Research Session / PR #97)
1. **3BO / 3 Patti volume window:** `three_bo.cjs` includes current bar in 9D vol avg and rounds to 1 dp vs `alpha/three_patti.py` excluding current bar and unrounded.
2. **Swing VCP ATR multiple:** `swing_lab_engine.js` uses `3.5×ATR` vs `3.6×ATR` in `market-lab/lab/swing.py` and `entry_monitor.js` doc string.
3. **Intraday `daySum`/`weekSum`:** Literal `(h+l)` formula in `intraday_engine.js:61-62` (non-binding for normal prices).
4. **ALPHA Lab cross-module drift:** Align `52WH_BREAKOUT`, `RETEST`, `PULLBACK20`, `EARLY_LEADER`, `FAILED_BD_REVERSAL`, `daily_picker.py` `history_30d` look-ahead, and `fundamental_alpha` eligibility.
5. **Corporate actions (593 unresolved events):** Audit `adjustment-status.json` / `corporate-action-review.json` artifact before expecting full adjusted coverage; align dividend adjustment scope between `adjust_eod.py` and `export_adjusted_eod.py`.
6. **Exit / chase / red-flag harmonization:** Unify chase cap (`3.0%` vs `3.5%` vs `4.0%` vs `5.0%`), `entry_monitor.js` `close >= pivot * 0.995`, `entry_monitor.js:1581-1612` fill bypass, and `FAILED_BD_REVERSAL` in `isRejectedLane`.

### Product / UX Decisions
1. **Telegram `TRIGGER` suppressing confirmed `BUY` chart:** Decide whether intraday text-only `TRIGGER` should continue suppressing the EOD confirmed `BUY` (with its daily candlestick chart), especially when `TRIGGER` is `'unknown'`.
2. **Mobile Chart FAB overlap (`390×844`):** Relocate or hide the floating `↻ Sync` button inside Chart view so it doesn't overlap the volume axis / `-`/`+` zoom buttons.
3. **Lazy bar loading gaps:** `Compare` overlay, `Edge Lab` default universe (`3` symbols), and `Overview` `5D Hold` require fetching charts for selected symbols on demand instead of relying solely on previously opened charts.
4. **`localStorage` quota & Cache Storage eviction:** Move large radar/live caches (`breakouts-server-radar-v1` up to 8 MB) to IndexedDB or trim stored payloads so user notes (`breakouts-research-v1`) cannot hit `QuotaExceededError`; prune old `breakouts-charts-*` caches in `sw.js`.
5. **Third-party source labelling:** `eod_client.js:27` displays `'NSE EOD archive'` when `official_refresh === false`; confirm desired wording for GitHub-published mirrors.
6. **Silent workflow error policy:** Decide which `continue-on-error: true` / `|| echo "::warning::"` steps in `nse-pages.yml` and `exit 0` paths (`refresh_live_data.py`, `fetch_live_yahoo.py`) should fail CI loudly vs warn.
7. **2027 Union Budget / Muhurat:** Add any NSE circular updates (e.g., Sunday Budget special session if announced, Muhurat timings for `2027-10-29`) to `data/sebi-rules.json`.

## 4. Inaccessible Local Dependencies
- Local encrypted `paper-data` contents (intentionally untouched/undecrypted — requires owner's `T1_PAPER_KEY`).
- Production Telegram bot credentials (`T1_PAPER_BOT_TOKEN`, intentionally untouched).
- Separate local Antigravity research session workspace/databases (isolated; not accessed).
