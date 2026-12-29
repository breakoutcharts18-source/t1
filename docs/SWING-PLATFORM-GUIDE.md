# T1 Swing Trading Platform — Evidence, Architecture & Operations Guide

## 1. Phase 0 Audit & Architectural Continuity

An end-to-end audit of `https://breakoutcharts18-source.github.io/t1/` (`main` branch) preserved every working module, local user dataset, deep link (`?setup=swing#radar`, `?setup=3bo#radar`), canvas chart engine, offline Service Worker (`sw.js`), and lazy-loaded bundle architecture (`index.html` < 100 KB shell + hashed CSS/Core + 5 lazy chunks: `chart`, `discovery`, `markets`, `research`, `quant`).

Key architectural improvements implemented without breaking legacy contracts:
- Eliminated stale inline blobs and ensured `window.__BC_DISABLE_YAHOO_QUOTES=true` in EOD builds (`scripts/build_app.mjs`).
- Unified color tokens across dark (`Slate Signal`) and light (`Warm Chalk`) themes via CSS custom properties (`--bc-pos`, `--bc-neg`, `--bc-warn`, `--bc-ink`, `--bc-bg`).
- Fixed duplicate concurrent fetch loops and wired `listing-dates.json` ISIN resolution in `#datahealth` (`scripts/intel_desks.js`), fixed contraction tag labels (`C{index}`) and consistent structural stop risk labeling in `#hub` Decision Brief (`scripts/research_hub.js`), and fixed `globalThis.BCRedFlags` resolution (`scripts/earnings_engine.js`).

---

## 2. Modular Engine Architecture (`scripts/`)

All 12 quantitative and risk engines expose UMD browser globals and CommonJS Node exports, included in `coreEntries` inside `scripts/build_app.mjs` and verified in CI (`.github/workflows/nse-pages.yml`):

| Module | Global API | Revision | Responsibility |
|---|---|---|---|
| `scripts/data_health_engine.js` | `BCDataHealth` | `t1-data-health-r1` | `Asia/Kolkata` IST trading calendar, freshness classification, safe % growth (blocking negative/zero bases), basis mismatch checks, P&L reconciliation, statement & ISIN integrity audit |
| `scripts/earnings_engine.js` | `BCEarnings` | `t1-earnings-r1` | Up to 12Q sales/OP/PAT/EPS/OPM trends, strict 8Q same-basis TTM YoY requirement, earnings-driver bridge ("What is driving earnings growth?"), accounting/governance flags, 4 sector templates + General, 15 `FUND_PRESETS` |
| `scripts/aplus_screener.js` | `BCAplus` | `t1-aplus-r1` | 6-pillar 100-pt hypothesis scoring, completed-session (`[0..n-2]`) base & VCP contraction detector, 5-class volume classifier, Emerging Leaders filter, 7 opportunity stages |
| `scripts/post_results_engine.js` | `BCPostResults` | `t1-post-results-r1` | IST market-session announcement timing (`Before open` / `During hours` / `After close` / `Non-trading`), actionable session mapping, gap/RVOL/drift (1–20d)/gain retention, 8 research presets |
| `scripts/institutional_engine.js` | `BCInstitutional` | `t1-institutional-r1` | Cross-exchange mirrored deal deduplication, same-day flip netting, SHP quarterly filings strictly separated from OHLCV behavior, 6 classifications, 6-criteria Stealth Screener |
| `scripts/regime_perf_engine.js` | `BCRegimePerf` | `t1-regime-perf-r1` | Rolling 20/60/120/252D completed-signal breakout evaluation (excluding incomplete tail windows), chronological `+1R`/`+2R` vs `-1R` checks, MFE/MAE, 7 market environments, India VIX explicit status |
| `scripts/false_breakout_engine.js` | `BCFalseBreakout` | `t1-false-breakout-r1` | 14 false-breakout risk factors, walk-forward train/test split with embargo, 5-bin calibration, AUC/Brier comparison excluding ML scores when failing to beat rule baseline |
| `scripts/trade_planner_engine.js` | `BCTradePlanner` | `t1-trade-planner-r1` | 6 stop methods, uncapped structural risk %, budgeted sizing constrained by cash, heat, & 2%-ADV liquidity, delivery statutory charges + slippage, 7-dimension quality panel, `1R`/`2R`/`3R` scenarios |
| `scripts/portfolio_sim_engine.js` | `BCPortfolioSim` | `t1-portfolio-sim-r1` | Open + planned portfolio heat/sector/industry/correlation audit, separate Stock Quality vs Portfolio Suitability, Concurrent Planned Trigger & 5 labeled Stress Scenarios |
| `scripts/journal_intel_engine.js` | `BCJournalIntel` | `t1-journal-intel-r1` | Expectancy in R, profit factor, MFE/MAE, entry slippage, exit efficiency, 6 breakdowns, 12 automated mistake checks with supporting trades, 9-question weekly review, immutable local Decision Ledger (`bc_decision_ledger_v1`) |
| `scripts/research_centre_engine.js` | `BCResearchCentre` | `t1-research-centre-r1` | 13 historical swing strategies with statutory delivery costs, slippage, liquidity/circuit skip & gap-through-stop fills, Dev/Val/Test walk-forward, Phase 12A Strategy `A → F` Filter Ladder & Leave-One-Out ablation |
| `scripts/intelligent_alerts.js` | `BCIntelAlerts` | `t1-intel-alerts-r1` | 19 alert categories prioritized (P1 Holding/Plan > P2 Watchlist > P3 Universe), deduplicated per session, with what/when/why/evidence/level/freshness/invalidation |

---

## 3. Scoring Models, Setup Rules & Research Assumptions

### 3.1 A+ Swing Setups (`BCAplus` — 100-Point Hypothesis Score)
All points represent **uncalibrated research weights**, never win probabilities (`"Research hypothesis score (0–100 across 6 independent pillars). Validate expectancy & win rate in Strategy Lab — a score of 90 is NOT a 90% probability of success."`):

- **Price Strength (20 pts)**: RS percentile (`0–100`), RS delta (`5/10/21` sessions), Nifty 500 & sector relative performance, proximity to 52W/ATH highs, alignment (`Close > SMA20/50/150/200`), rising 50/200 DMAs, RS new highs before price, strength on negative market sessions.
- **Volume & Accumulation (15 pts)**: Relative volume vs prior `10/20/50` sessions, up/down volume ratio (`udvr20`), accumulation vs distribution days, dry-up during consolidation, pocket pivots, OBV, MFI, delivery % expansion where verified. Never attributes institutional flow from OHLCV alone.
- **Base Quality (15 pts)**: Reproducible pattern classification (`VCP`, `Flat Base`, `Cup & Handle`, `High Tight Flag`, `Three Weeks Tight`, `Ascending Triangle`, `Tight Consolidation`, `First Pullback`, `Retest`, `IPO Base`, or `Uncertain`), sequential contractions (`C1..C4`) strictly tighter, ATR/range/volume compression, support & resistance consistency, failed attempt count, overhead supply.
- **Fundamentals (20 pts)**: 12Q revenue & EPS YoY acceleration, operating margin expansion, 8Q same-basis TTM growth, ROE/ROCE, cash conversion, absence of high-severity red flags.
- **Sector Leadership (10 pts)**: Industry RS percentile across multi-session timeframes, participation (`% > 50/200 DMA`, `% RS >= 80`), industry earnings trend, counter-sector resilience.
- **Risk & Entry Quality (20 pts)**: Uncapped structural stop distance (`Close` vs invalidation level), distance from pivot (`-5%` to `+3%`), upcoming results blackout check, liquidity vs position size.

### 3.2 Initial A+ Eligibility Gates & Opportunity Stages
Default configurable eligibility (`DEFAULT_ELIGIBILITY`):
- Price `>= ₹50`
- 20D Average Daily Turnover `>= ₹5 Cr`
- Relative Strength `>= 85`
- `Close > SMA50`, `Close > SMA200`, `SMA50 > SMA200`
- Within `15%` of 52-week high (`offHigh <= 15%`)
- Average Daily Range `<= 6%`
- No unresolved corporate actions, no material governance/accounting warning, no stale price date, no setup failure.

**Lookahead & Pivot Integrity**: Pivot highs and 20D average volume baselines strictly exclude the triggering bar (`[0..n-2]`). Any stock with `close < pivot` is **never** labeled `CONFIRMED BREAKOUT`.
Stages: `EARLY WATCH`, `NEAR PIVOT` (`-5%..0%`), `CONFIRMED BREAKOUT` (`0%..+3%` on `RVOL >= 1.5×`), `RETEST`, `EXTENDED`, `FAILED`, `REVIEW`.

### 3.3 Fundamental Presets (`FUND_PRESETS` — 15) & Post-Results Presets (`POST_RESULTS_PRESETS` — 8)
- **Fundamental Screener (`#hub` → `Fundamental Screener`)**: (1) Earnings Acceleration, (2) Sales & Profit Acceleration, (3) Margin Expansion, (4) High ROCE Growth, (5) Improving Cash Flow, (6) Debt Reduction, (7) Earnings Turnaround, (8) Consistent Compounders, (9) Strong Business Near Breakout, (10) High Growth Without Red Flags, (11) Institutional Ownership Increasing, (12) Promoter Confidence, (13) Earnings Quality Improvement, (14) Early Business Recovery, (15) Fundamental & Technical Leadership. Includes user filter combiners, saved screens, and CSV exports.
- **Post-Results Momentum (`?setup=swing#radar` → `Post-Results`)**: (1) Earnings Gap-Up, (2) High-Volume Results Breakout, (3) Post-Results Tight Consolidation, (4) First Pullback After Results, (5) Post-Results Flag Breakout, (6) Strong Results Delayed Reaction, (7) Strong Results Weak Reaction, (8) Earnings Reversal Risk. Tracks IST announcement timing (`Before open`, `During hours`, `After close`, `Non-trading`) to establish the earliest actionable trading session.

### 3.4 Backtesting, False Breakouts & Ablation (`BCResearchCentre`, `BCFalseBreakout`)
- **Strategies (13)**: 20D Pivot Breakout, 52W High Breakout, VCP Breakout, First Pullback to 20 DMA, Breakout Retest & Reclaim, Earnings Momentum Proxy, Post-Results Consolidation, RS Leadership (`RS >= 85`), Sector Leadership, Pocket Pivot / Accumulation Breakout, 3-Week Tight Breakout, IPO Base Breakout, Earnings + Technical Confluent Breakout.
- **Phase 12A Filter Ladder**: Compares matched strategies `A (Price Breakout)` → `B (+ RS)` → `C (+ Earnings)` → `D (+ Sector)` → `E (+ Accumulation)` → `F (+ Market Regime)` alongside Leave-One-Out ablation to report whether every filter earns its keep on expectancy, win rate, drawdown, capital utilization, and missed profitable opportunities.
- **Realistic Friction Model**: `20 bps` slippage per side (`40 bps` round trip), delivery STT (`0.1%` each side), statutory stamp/exchange/SEBI/GST (`0.025%`), gap-through-stop fills, illiquidity/circuit filters, and strict chronological Dev/Validation/Test splits with embargo.
- **False Breakout Benchmark Gate (Phase 9)**: Evaluates 14 risk factors and only activates ML scoring if out-of-sample AUC & Brier beat the simple rule baseline; otherwise explicitly reports failure and excludes ML from ranking.

---

## 4. Integrated Screens & Daily Workflows

- **Homepage (`#today` — Swing Trading Command Centre)**: Supports **Morning Review**, **Market Hours**, and **Evening Research** workflows across 8 daily intelligence sections (Market Conditions, Today's Best Opportunities [0–5 strict cap, comfortable showing 0], Almost Ready Near-Pivot, Fresh Earnings Leaders, Emerging Sectors, Portfolio Attention, What Changed Since Yesterday, Trading Performance) while retaining `#t1SwingBoard`, Market Overview, and Bulk Buys.
- **Primary Discovery (`?setup=swing#radar`)**: A+ Swing Setups + Emerging Leaders + stage tabs + Post-Results + clickable score formula inspector modal + uncapped structural stop risk + chart VCP contraction overlays (`scripts/chart.js`) + CSV export.
- **Unified Stock Research (`#hub`)**: Instant 5-Question Decision Brief (`Financially Strong?`, `Leadership?`, `Accumulation?`, `Technical Setup?`, `Within Risk Limits?`), positive/negative evidence lists, 12Q earnings table, "What is driving earnings growth?" reconciliation bridge, quality flags, sector templates, ownership & filings.
- **Institutional Intelligence (`#flows`)**: Deduplicated bulk/block net flows (intraday flips removed), separate delayed quarterly SHP vs OHLCV behavior, 6 classifications, 6-criteria Stealth Screener.
- **Sector Leadership & Market Regime (`#sectors`, `#groups`)**: 5/10/21/63/126D heatmaps, 6 industry lifecycle stages, Counter-Sector Strong Leaders, rolling 20/60/120/252D completed-window breakout hit/hold/`+1R`/`+2R` metrics, 7 environment classifications.
- **Portfolio, Trade Planner & Journal (`#portfolio`)**: 6-stop Trade Planner (`1R/2R/3R`), Stock Quality vs Portfolio Suitability separation, `"What happens if all my planned trades trigger?"` concurrent simulator, 5 stress scenarios, automated 12-mistake journal audit, 9-question weekly review, immutable Decision Ledger & counterfactual comparison.
- **Alerts & Data Integrity (`#alerts`, `#datahealth`)**: 19 prioritized alert categories with explicit browser-open boundary disclosures; live IST session freshness, TTM/ISIN/basis/P&L verification (`#datahealth`).

---

## 5. Data Sources, Coverage & Explicit Limitations

| Data Domain | Primary Source | Cadence / Lag | Known Limitations / Explicit `Unavailable` Handling |
|---|---|---|---|
| **NSE EOD OHLCV & Splits/Bonus** | Published GitHub NSE EOD archive (`build_eod.mjs`) | Daily post-close (`Asia/Kolkata`) | Unresolved corporate actions (`adjustment_status`) automatically exclude affected symbols from adjusted scans (`EOD_REQUIRE_ADJUSTED=1`). |
| **NSE Security Master & Listing Dates** | NSE CM MII / `listing-dates.json` | Build-time sync | `DATE OF LISTING` reflects NSE listing date; not always original incorporation/IPO date across exchanges. |
| **Point-in-Time Index Universe** | Pinned MIT PIT ISIN spans & Nifty 500 snapshots | Build-time static | Daily ISIN archive covers post-archive sessions; earlier multi-year simulations still carry survivorship limitations (`pointInTimeUniverse: false` flagged explicitly in `groups.json`). |
| **Quarterly Results (XBRL)** | NSE XBRL filings (`live-fundamentals.json`) | Quarterly (`filed` date enforced causal) | Same-basis (`Consolidated` vs `Standalone`) enforced for TTM; negative/zero prior bases block `%` growth (`Turnaround`/`Loss widened`). |
| **Sector-Specific Ratios** | XBRL + baseline ratios (`company-metrics-baseline.json`) | Baseline / periodic | Bank NIM/GNPA/NNPA/CAR/PCR, IT headcount/attrition/deal wins, and commodity realization breakdowns render `Unavailable` unless verified data exists in XBRL. |
| **Analyst Consensus Estimates** | — | None | Licensed dated consensus EPS unavailable; earnings surprise % is never fabricated. |
| **Shareholding (FII/DII/Promoter/Pledge)** | NSE Quarterly SHP (`fii-ownership.json`) | Quarterly lag | Prominently displays `holdings_qe` reporting period & filing date; never presented as real-time institutional buying. |
| **Bulk / Block Deals & Delivery** | Public exchange deal disclosures (`live-deals.json`) | End-of-day | Cross-exchange duplicates & intraday flips are netted out; BSE deal coverage & delivery `%` vary by feed availability. |
| **India VIX History** | Delayed market overlay (`BCLive`) | Session / live overlay | Multi-year historical VIX series is `Unavailable` in static offline EOD JSON unless delayed live feed is hydrated. |
| **Portfolio / Plans / Journal / Ledger** | Browser `localStorage` / IndexedDB | Real-time local | Private to browser profile; zero server upload; back up via Portfolio `Export JSON` / `Cmd+K -> Workspace Backup`. |

---

## 6. Build, Verification, Deployment & Rollback Procedures

### 6.1 Local Build & Verification Suite
```sh
node --check scripts/*.js scripts/core/*.js
node scripts/test_upgrade.cjs
node scripts/test_scan_engine.cjs
node scripts/test_platform_edge.cjs
python3 scripts/test_build_app.py
python3 -m unittest scripts/test_catalysts_full.py
node validation/test_build.cjs
node validation/test_prices.cjs
node scripts/build_app.mjs _site --mode eod
python3 scripts/audit_production_html.py _site/index.html
python3 scripts/e2e_smoke.py _site
```
All client unit tests, build checks, HTML production audits, E2E smoke gates, and comprehensive 13-suite Desktop (`1280×800`) + Mobile (`390×844`) Playwright checks verified locally against `_site/` with `0` uncaught JS exceptions, `0` console errors, `0` same-origin 4xx/5xx responses, SW reload preservation verified, and no horizontal overflow (`<= 16px` desktop, `<= 20px` mobile).

### 6.2 Previewing Locally
```sh
node scripts/build_app.mjs _site --mode eod
python3 -m http.server 8080 --directory _site
```
Open `http://127.0.0.1:8080/?setup=swing#radar` or `#today` locally (ensure `_site/data/*` and `_site/eod/*` snapshots exist via CI or local fixture seeding for full offline hydration).

### 6.3 Production Deployment Procedure (Requires Explicit User Approval)
1. Review `git status` and `git diff` to ensure only intended source, CI, test, and documentation files are staged (never commit `_site/` or private exports).
2. Run pre-push verification (`test_upgrade.cjs`, `test_platform_edge.cjs`, `test_scan_engine.cjs`, `test_build_app.py`).
3. Push `main` to `origin` (`git push origin main`).
4. `.github/workflows/nse-pages.yml` automatically executes: JS syntax & unit gates → EOD NSE mirror & XBRL ingestion → `build_app.mjs _site --mode eod` → `build_eod.mjs` → `build_suite_snapshots.mjs` → `build_catalysts_store.py` → `build_search_index.py` → `production_data_audit.py` → `audit_production_html.py` → Playwright `e2e_smoke.py` → `actions/deploy-pages@v5`.
5. Production publishes ONLY if all gates pass cleanly.

### 6.4 Rollback Procedure
- **Instant Git Revert**: Identify the previous known-good commit (`git log -n 5 --oneline`), run `git revert <bad_commit_sha>` (or revert merge PR), and push `main` (`git push origin main`) so `.github/workflows/nse-pages.yml` rebuilds and re-deploys cleanly with fresh cache-busted asset hashes and updated `sw.js`.
- **GitHub Pages UI Re-run**: In GitHub Actions → select the last green workflow run prior to the change → click **Re-run all jobs** (or deploy prior Pages artifact if immediate restore is needed before reverting git history).
- **Client Cache Recovery**: Because `build_app.mjs` stamps hashed filenames (`app.<hash>.css`, `app-core.<hash>.js`, chunk hashes, and `sw.js` `__BC_CACHE_VERSION__`), re-deploying triggers automatic Service Worker cache invalidation on next page reload while keeping user `localStorage` / IndexedDB watchlists, portfolios, and journal intact.
