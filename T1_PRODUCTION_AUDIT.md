# T1 Production Forensic Audit

**Branch:** `engineering/production-reliability` (branched from `main` at `a95845bd1b9a7a56b3f52add0ba19115e388569e`)  
**Audit Timestamp:** `2027-01-02T04:24–04:39Z` (Saturday morning, IST `2027-01-02 09:54–10:09`)  
**Production URL:** `https://breakoutcharts18-source.github.io/t1/`  
**Scope Note:** Independent production engineering audit. No modifications made to `main`, PR #97 (`research/phase01-local`), `data/edge-history.json`, `alpha/reports/*`, or strategy definitions. Zero alerts sent to production Telegram channel.

---

## 1. Actual Production State (Verified Live)

| Component / Endpoint | Observed State | Status |
|---|---|---|
| Live site (`index.html`) | HTTP 200 OK; title `Breakout Charts · Swing workspace`; 0 console errors across 24 browser steps | Healthy |
| `eod/radar.json` | `2,541,342` bytes; `latest: 2027-01-01`; `version: 32661ccddcef3751a546b9d8`; `1,863` symbols (`1,460` EQ eligible); `adjustment.status: partial` (`1,427` received, `67` applied, `593` unresolved) | Partial / Current |
| `eod/suite-manifest.json` | `sessionDate: 2027-01-01`; `generatedAt: 2027-01-02T00:59:41.283Z` | Current |
| `eod/swinglab.json` | `lastDate: 2027-01-01`; `2,877,625` bytes; `simOpenCount: 9`; `simCombo: vcp|rr3_40`; top 260 liquid stocks | Current (capped universe) |
| `data/daily_picks.json` | `session_date: 2027-01-01`; `data_status: FRESH`; `high_confluence: 3`, `technical_alpha: 5`, `emerging: 8`, `failed: 12` | Current |
| `eod/market-health.json` | `latest: 2027-01-01`; `healthScore: 30`; benchmark `NIFTY 500` ends `2026-12-30` (2 sessions behind) | Benchmark lagged |
| `eod/intraday-levels.json` | `latest: 2027-01-01`; sessions `{2027-01-01: 1700, 2027-01-04: 1700}` | Current |
| `live-data/live-quotes.json` | `sessionDate: 2026-12-28`; `fetchedAt: 2026-12-28T05:22:15Z`; `1,856` quotes (`1,861` totalCount) | **STALE (5 days)** |
| `intraday-data/intraday.json` | `date: 2026-12-31`; `previous: 2026-12-30`; `175/224` F&O symbols; `fetchedAt: 2026-12-31T15:43:08.133Z` | **STALE (missing 2027-01-01)** |
| `data/data-quality.json` | `overall_status: attention`; `healthy: 6`, `partial: 13`, `stale: 0`, `unavailable: 0` (did **not** monitor `live-quotes.json` or `intraday.json`) | Blind to live/intraday staleness |
| `nse-health.json` (v5.0) | `status: available`; `latest_session: 2027-01-01`; `507` sessions; `source_commit: 71069a4c...` | Valid file, **UI dialog broken** |
| `NSE Diagnostics` dialog (UI) | Shows `"Invalid diagnostic report. No verified server report. Existing prices were not changed."` | **BROKEN in prod (fixed on branch)** |
| `paper-data` branch | Exists; encrypted ledger last updated `2027-01-01T18:37:15Z` (untouched; never decrypted) | Active |
| `edge-history.yml` CI | Failing since at least `2026-12-24` (runs `51629327338`, `52506572080`) | **FAILING** |
| `eod-auto-sync.yml` CI | Reporting `success` while silently throwing `JSONDecodeError` at byte `2,000,000` on 12+ consecutive runs since `2026-12-29T14:02Z` | **SILENTLY DEAD (fixed on branch)** |
| Push runs on `main` | Runs `53189708972`, `53185332248`, `53185332221` (commits `a95845b`, `10e6dcb`) stopped with `action_required` | Operational risk |
| Open PRs | PR #97 `research/phase01-local` (isolated `research/phase01/*` files — untouched) | Active parallel research |

---

## 2. Findings Across All 16 Audit Areas

### 2.1 Live & EOD Data Synchronization
- **P0 (Fixed):** `.github/workflows/eod-auto-sync.yml` truncated `radar.json` (2.54 MB) at `2,000,000` bytes (`r.read(2_000_000)`), swallowed `JSONDecodeError`, printed `"skipping dispatch decision."`, and exited `0` (false green on 12+ consecutive runs since Dec 29). Only `nse-pages.yml`'s own 6 daily cron runs kept production fresh.
- **P1 (Fixed):** `scripts/intraday_feed.cjs` `combine()` overwrote fresher fallback data (e.g., Groww `t: 600`) with stale higher-priority data (Yahoo `t: 570`) and could regress one timeframe (`five`/`three`) when merging same-source updates.
- **P1 (Operational — unresolved):** GitHub Actions scheduled crons for `live-quotes.yml` (`7,22,37,52 3-10 * * 1-5`) and `intraday.yml` (every 5 min) are severely throttled/delayed by GitHub's scheduler. From Dec 29–Jan 1, `live-quotes.yml` fired only twice daily at ~10:35–10:55 UTC (16:05–16:25 IST, after close!) and ~17:40–18:20 UTC, causing `live-data` to remain stuck on `2026-12-28`. Same pattern caused `intraday.yml` to skip all trading-hour scheduled runs on `2027-01-01`.
- **P1 (Fixed):** `scripts/bhavcopy_fallback.py` rejected an entire session's bhavcopy on any single split/bonus ex-date (`PREV_CLOSE != prior CLOSE_PRICE`).

### 2.2 NSE Equity Universe & Mid-Cap / Small-Cap Completeness
- `prepare_eod.py:32`, `nse_health.py:34`, `core/indicators.js:240`, and `core/personal_sync.js:131` strictly keep `SERIES == "EQ"`, excluding `BE`, `BZ`, `SM`, `ST`, `SZ` (SME Emerge and trade-for-trade mid/small caps).
- `prepare_eod.py:170-171` drops any EQ stock with `<274` sessions or missing a bar on `latest` (IPOs/recent listings/halted names). `build_extra_charts.py` builds lazy chart JSONs only for `<274`-session EQ stocks plus `BE`/`SM`/`ST` names referenced by deals/ownership.
- `build_suite_snapshots.mjs:585` caps Swing Lab to top **260 liquid** symbols (`>=220` sessions).
- `intraday_feed.cjs:15-21,234` scopes intraday scans strictly to active NSE stock futures underlyings (`175/224` with complete reference periods on Dec 31).
- `core/indicators.js:104` sets default `quality` floor at `turn >= 2 Cr` and `close >= ₹30`, filtering out smaller names from default quality tabs.
- `local-companion/market-lab/app.py:575,585` restricts universe to Nifty 500 + F&O and truncates broker subscriptions at `[:990]` alphabetically.
- `core/indicators.js:100` regex matches `GILT`/`ETF`/`LIQUID`/`REIT` substrings (falsely flags `PNBGILTS` when `equitySymbols` is absent in local/fallback mode; mitigated in server mode via `chart_host.js:87`).

### 2.3 Yahoo Finance Reliability
- Default Cloudflare Worker proxy `https://yahoo-proxy.breakoutcharts18.workers.dev/` is documented as returning HTTP 400 (`workers/yahoo-proxy/README.md:3`), yet remains hardcoded in `scripts/live_overlay.js:26` and `scripts/yahoo_quotes.js:8`.
- **P1 (Fixed):** `scripts/yahoo_quotes.js:57-62` and `local-companion/market-lab/app.py:369` read `chartPreviousClose` before `previousClose`, distorting `%` change across multi-day ranges (e.g., `+30.0%` instead of `+0.78%`).
- **P1 (Fixed):** `workers/yahoo-proxy/worker.js:101` accepted `0`/negative fallback `chartPreviousClose`.
- **P1 (Fixed):** `scripts/paper/source.mjs:78-91` only hit `query2.finance.yahoo.com` with no `query1` failover, no retry, and zero batch logging.
- **Unresolved:** `fetch_live_yahoo.py:33-40` has no proxy failover or crumb/cookie flow; `fetch_live_yahoo.py:553-554` skips same-timestamp corrections; `fetch_live_yahoo.py:260-280` drops legitimate ≥5:1 splits before EOD refresh; `fetch_live_yahoo.py:115-128` lacks symbol rename/alias mapping (e.g., `ZOMATO`→`ETERNAL`).

### 2.4 Market Lab Integration
- Static MIT-ported setup guides in `scripts/market_lab_data.js`; local runtime runs separately on `127.0.0.1:8810` (no CORS headers) bridged via `local-companion/swing-monitor.cjs` (`127.0.0.1:8844/quotes`).
- **P2 (Fixed):** `scripts/market_lab_data.js:11` contained invalid placeholder tickers `MAXHEALTH_X`, `DELHIVERY_X` and duplicate renamed ticker `ZOMATO` alongside `ETERNAL`.
- **P2 (Fixed):** `local-companion/market-lab/lab/swing.py:18` double-charged 18% GST on the GST-inclusive DP fee (`₹15.93`).
- **Unresolved:** `market_lab_data.js:11` `sxYahoo` omits 6 of 20 `sxSectors` indices; `market-lab/app.py:35` `_C` cache has no TTL eviction; `app.py:529-541` duplicates `/api/lab/trades` route check; `lab/prices.py:226` only checks OAuth CSRF `state` for `fyers`/`paytm`.

### 2.5 Stale Prices, Timestamps & Misleading Labels
- **P0 (Fixed):** `scripts/core/nse_diag.js:22` checked legacy MCP fields (`checked_at`, `market_data_published === false`, `connected|failed`) against v5.0 `nse-health.json` (`checked_at_utc`, `available|stale`).
- **P1 (Fixed):** `scripts/live_overlay.js:460` reported `lastStatus = 'ok'` whenever a cached snapshot existed even after refresh failure.
- **P1 (Fixed):** `scripts/market_health_engine.js:65-69` reported `confidence: 'moderate'` without checking whether `benchmark.latest === latest` (live `2026-12-30` vs `2027-01-01`).
- **P2 (Fixed):** `scripts/research_hub.js:1434,1440` labeled external concall summary links as `"readable AI concall summaries"` / `"Concalls & AI Summaries"` despite `ai_status: "not_used"` and `summary_mode: "external_published_only"`.
- **P2 (Fixed):** `scripts/portfolio_desk.js:828` labeled `Swing Lab — Auto (36 open · 14 closed)` using unfiltered `openTrades` while `#swinglab` displayed `9` simulated positions. Now renders `9 sim · 36 raw · 14 closed`.
- **Unresolved:** `scripts/eod_client.js:27` masks third-party mirror `SandeepMandhan/ekdost-nse-data` as `'NSE EOD archive'` even when `official_refresh === false`; `scripts/fetch_live_yahoo.py:619` and `worker.js:200` hardcode `"delayedMinutes": "3-5"` despite a 15-min scheduled cadence.

### 2.6 Trading-Calendar Accuracy (2027 Audit)
- **P0 (Fixed):** `scripts/swing_engine.js:133-146` only included **2026** holidays (`years = new Set(['2026'])`). `Swing.setCalendar()` was not called by `eod-auto-sync.yml`, `build_eod.mjs`, `bhavcopy_fallback.py`, `eod_client.js`, or `swing_board.js`. All 10 official 2027 NSE holidays from `data/sebi-rules.json` (`NSE/CMTR/78111 & BSE 20261222-8`) are now built into `swing_engine.js` and loaded from `data/sebi-rules.json` in `eod-auto-sync.yml`, `build_eod.mjs`, and `bhavcopy_fallback.py`.
- **P0 (Fixed):** `scripts/entry_monitor.js:32-38` (`NSE_HOLIDAYS_DEFAULT`) missed `2026-01-15`, `2026-03-31`, and 6 weekday 2027 holidays (`2027-03-10`, `04-15`, `04-19`, `05-17`, `06-16`, `10-29`). Synced to `data/sebi-rules.json`.
- **P1 (Fixed):** `scripts/insights.js:135` `calendarGap` defaulted to `2026-` only; extended to `2026-` and `2027-`.
- **P1 (Fixed):** `scripts/data_health_engine.js:55` ignored `globalThis.Swing` when `calendar` argument was omitted.
- **Unresolved:** `2026-11-08` (Diwali Muhurat) is treated as a regular session in `swing_engine.js` (pinned by `test_swing.cjs:11-12` for EOD bhavcopy expectations) but marked `is_regular_session: false` in `data/sebi-rules.json`. `export_adjusted_eod.py:186` omits 2027 special sessions; `live_overlay.js` fallback, `worker.js`, and Market Lab `lab/live.py`/`lab/prices.py` remain Mon–Fri only.

### 2.7 Missing / Duplicated Securities & Adjusted vs Unadjusted Prices
- **P2 (Fixed):** `nse_isin_universe_history.cjs:2` and `nse_symbol_history.cjs:2` accepted impossible calendar dates like `2026-02-31`.
- **P2 (Fixed):** `scripts/nse_ingest.py:5` threw cryptic `ImportError` after `nse_health.py` v5.0 removed legacy MCP exports; now raises an explicit retirement `RuntimeError`.
- **Unresolved:** Corporate-action review queue has **593 unresolved events** on live `2027-01-01` (`adjustment.status: partial`). `adjust_eod.py` adjusts only `bonus`/`split`/`consolidation` (excluding dividends/rights/demergers), whereas `export_adjusted_eod.py` scales OHLC by `adj_close/close` (including dividends) while adjusting volume only by splits. `personal_sync.js:154-155` back-adjusts prices without adjusting volume for splits.

### 2.8 Silent Failures, Misleading Exit Codes & CI Recovery
- **Fixed:** `eod-auto-sync.yml` now exits `1` on `radar.json` fetch/parse failure instead of `0`. `production_data_audit.py` now supports `--live-quotes` / `--intraday` staleness reporting.
- **Unresolved:** `refresh_live_data.py:726` returns `0` even on 100% fetch failure; `fetch_live_yahoo.py:775,841` returns `0` on `provider_failed` when `--previous` exists; `live-quotes.yml:97` publishes on `"partial"` even if 95% of batches failed; `production_data_audit.py:544` always exits `0` regardless of `stale`/`unavailable`. `nse-pages.yml` wraps 8+ steps in `continue-on-error: true` or `|| echo "::warning::"`.
- **Failing CI:** `edge-history.yml` fails in `studies/prepare.py` with `RuntimeError: Missing pinned local bhavcopy for 2022-03-07; direct exchange network fetches were removed from validation/sources.py.`

### 2.9 Browser Performance, Caching, Storage & Mobile UX
- **P1 (Fixed):** `sw.js:62-73` poisoned cached `./index.html` with any navigated HTML page (e.g., `alpha-lab.html`, `nse-test.html`) and omitted `/research-health.json` and `/alpha/reports/` from `DYNAMIC_PREFIXES`; asset misses lacked `.catch()`.
- **Unresolved Storage/Memory Risks:** `eod_client.js:69,80` caches up to 8 MB in `localStorage` (`breakouts-server-radar-v1`) alongside `bc-live-yahoo-snap-v1` and `market-sector-reference-v1` (~5 MiB typical browser quota, threatening `breakouts-research-v1` saves). `chart_host.js:100,150` creates daily/versioned Cache Storage buckets with zero eviction. `storage.js:62` calls `store.getAll()` loading all IndexedDB bars into RAM.
- **Live Browser Findings (Desktop 1280×712 & Mobile 390×844):**
  - Swing Lab DOM peaked at `7,952` nodes (`11` tables, `61` rows); Companies `5,998`; ALPHA Lab `4,687`; Radar `4,074`.
  - Lazy bar loading causes `Compare` overlay (`"Not enough price bars to overlay selected stocks."`), `Edge Lab` (`Sample (3 of 3)`), and `Overview` `5D Hold` (`Partial cache (5/1460 bars)`) to show empty/partial metrics for unopened symbols.
  - Mobile Chart (`390×844`): floating bottom-right `↻ Sync` FAB overlaps the lower-right volume axis and occludes the chart's `-`/`+` zoom buttons; `Market status` pill truncates (`Mixed · Deterior...`).
  - Desktop Chart (`1280×712`): clicking setup chips/Reset auto-scrolls the left filter header so top mode tabs scroll out of sight.
  - `Events` header shows `"3 live · 1 stale · 6 unavailable ($0 stubs) · Built 2027-01-02 01:00 UTC"`.
