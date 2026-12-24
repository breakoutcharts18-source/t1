# TASKS — Breakout Charts T1 UI Rebuild

Branch: `ui-rebuild-v2` (main / live GitHub Pages site untouched)
Started: 2026-12-23
Rule: Continue implementation autonomously; do not pause for phase-by-phase confirmation. Do not merge or deploy to production without explicit approval.

## Task Tracker

| ID | Phase | Task | Status | Notes / Verification |
|---|---|---|---|---|
| A1 | 0 | Read whole repo and list every page, feature, and data source | DONE | Verified via full file inventory, `index.html` DOM/script scan, `scripts/apply_upgrade.py`, `scripts/upgrade_shell.js`, `.github/workflows/*.yml`, and Python/JS module headers. |
| A2 | 0 | Mark each data item as REAL, SAMPLE, or MISSING | DONE | Verified embedded `mcapitalData` / `mcFull`, `data/*.json`, and GitHub Actions build artifacts in `.github/workflows/nse-pages.yml`. |
| A3 | 0 | List formulas found in code (`U4`, `D4`, `W20`, `RS`, `VCP`, base status, streaks); explicitly exclude MR20 | DONE | Verified via repo-wide search and direct reads of `index.html`, `scripts/breadth_engine.js`, `scripts/market_health_engine.js`, `scripts/groups_engine.js`, `scripts/swing_lab_engine.js`, `scripts/scan_engine.js`, `scripts/fii_flows.js`, `scripts/flows_desk.js`, `scripts/intelligence_engine.js`, `scripts/upgrade_core.js`. |
| A4 | 0 | Identify current group view ("Industries") and confirm with user | PARTIAL | v2 retains Industries, Taxonomy and RS/RRG. The dedicated Groups/RRG/Matrix/Sector Map workspace still needs full parity integration; retain the legacy Industries view rather than deleting functionality. |
| A5 | 0 | Propose folder structure and plan, and create `TASKS.md` | DONE | Proposed folder structure and phased plan recorded below and in Phase 0 report. `TASKS.md` created on branch `ui-rebuild-v2`. |
| T1 | 1 | Font: Inter with system fallback; tabular numbers for all data | DONE | Verified computed `--font-sans` starts with `'Inter', system-ui` in headless Chrome (`v2.html`, `ui/tokens.css`, `ui/layout.css`); `font-variant-numeric: tabular-nums` applied to `.tnum`, tables, KPI values, and numeric inputs. |
| T2 | 1 | Spacing on 8px grid, 10px card corners, thin borders, no heavy shadows | DONE | Verified visually in `1440px`, `1024px`, and `390px` Chrome screenshots (`ui/tokens.css`, `ui/layout.css`): `--sp-1..5` (8px grid), `--radius: 10px`, 1px `--border`, zero card shadows. |
| T3 | 1 | Green, red, and orange only for market meaning; always include text or icon | DONE | Verified in screenshots (`Market` `▲ Strong`, `Journal` `▲ +₹1,920` / `▼ -980`, `Data health` `✓ Available` / `! Not published`) via `statusBadge()` helper in `ui/components/states.js`. |
| T4 | 1 | Top bar: logo, 5 tabs, global search, theme switch, settings | DONE | Verified in headless Chrome across dark/light themes: exact CSS variables match Section 4 tokens (`#0B0E14`/`#131823`/`#222938`/`#E8ECF4`/`#8A94A8`/`#6C8CFF`/`#2EBD85`/`#F6465D`/`#F0A23B` dark; `#F7F8FA`/`#FFFFFF`/`#E3E7EE`/`#141A26`/`#5C667A`/`#3D5AFE`/`#14875A`/`#D32F45`/`#A86200` light); theme persists in `breakouts-theme`; global search modal finds taxonomy symbol `INFY`. |
| T5 | 1 | Tabs: Market, Charts, Fundamentals, Screener, Groups; each has its own URL | DONE | Verified hash routes `#/market`, `#/charts/:symbol`, `#/fundamentals/:symbol`, `#/screener`, `#/groups`, and `#/settings/*` in headless Chrome (`ui/core/router.js`) with zero console/page errors. |
| T6 | 1 | Selected stock carries across Charts and Fundamentals | DONE | Verified in headless Chrome: opened `#/charts/TCS` → saw `TCS` + legacy saved entry `3900` → clicked `Fundamentals` tab → URL changed to `#/fundamentals/TCS` with `TCS` and legacy thesis loaded cleanly. |
| T7 | 1 | Move Journal, Edge Lab, Tools, Data health, and Backup into settings; all must work | DONE | Verified in headless Chrome: Journal loads legacy `breakouts-portfolio-v1` (`₹7,50,000`, `INFY` open, `RELIANCE`/`SBIN` closed, `50.0%` win rate); Tools position-size calculator & watchlist work; Data health probes all 15 feeds + lists saved `localStorage` keys; Backup exports/imports full JSON, research JSON & `breakouts-eod-v1`; Edge Lab reuses `scripts/trade_lab.js` — verified both honest empty state and live backtest run (`edgeLabRun: true`) against an isolated test-profile IndexedDB fixture. |
| T8 | 1 | Works at 1440px, 1024px, and 390px with no sideways page scrolling | DONE | Verified `document.documentElement.scrollWidth <= window.innerWidth` across all 30 viewport × route checks (`1440×900`, `1024×768`, `390×844` × 10 routes) with exit code 0 and visual screenshot inspection (including mobile tab spacing and sector badge wrapping fixes). |
| T9 | 1 | Loading, empty, and error states for every section | DONE | Reusable `renderLoading`, `renderEmpty`, and `renderError` (with Retry) in `ui/components/states.js` wired into every tab and settings view; verified honest empty states (Edge Lab, Charts without EOD DB) and unavailable feed states (Data health CI-only HTTP 404). |
| M1 | 2 | Status card: date, close time, Bullish/Neutral/Weak, traffic light, reason line | BLOCKED | Built UI card driven strictly from `daily_picks.json`/`market-health.json` (`▲ Strong (Green)`, session `2026-12-18`, verbatim `guidance` reason line, `"Close time: Not available in feed"`). Blocked on user confirming exact `Bullish`/`Neutral`/`Weak` thresholds & close-time rule. |
| M2 | 2 | MR20 range bar with marker | SKIPPED | User explicitly instructed to skip MR20. Remove the MR20 bar/marker and do not substitute `% > 20-DMA`, SMA20 or any other proxy. |
| M3 | 2 | U4, D4 and W20 cards, each with change from previous day | PARTIAL | U4/D4 may use the existing breadth feed. MR20 is excluded. W20 remains unavailable until its formula and eligible universe are specified; do not fabricate it. |
| M4 | 2 | Do / Don't playbook that changes with the market state | BLOCKED | Built Playbook card showing verbatim feed `guidance` (`"Selective-to-Full (100% cap in validated research)"`). Blocked on user-approved per-state Do / Don't bullets. |
| M5 | 2 | "Think three days ahead": next, +2, +3 sessions, all-three figure, sample size, small-sample warning | BLOCKED | Built honest card showing `"Not available"` for Next/+2/+3/All-three plus actual `edge-history.json` (`5` blocks) & analogue sample-size metadata (`small-sample warning` when `n < 30`). Blocked on exact 3-day-ahead rule. |
| M6 | 2 | All Market tab values calculated from data, none typed into the page | DONE | Verified in `ui/views/market.js` and headless Chrome: every rendered value/marker/delta comes from fetched JSON (`daily_picks.json`, `breadth.json`, `market-health.json`, `edge-history.json`), zero hardcoded numbers. |
| C1 | 3 | Chart header: symbol, sector, price, % change, data date, watchlist star, prev/next | DONE | Verified in headless Chrome (`final_charts_1440_dark.png`, `final_charts_390_dark.png`): `TCS`, sector badge, `₹6,117.72`, `▲ +0.46%`, `As of 2026-11-27`, `★ Saved`, `Fundamentals`, `Hide panel`, and Prev/Next list traversal. |
| C2 | 3 | Candles + volume; 1D/1W/1M; 3M/6M/1Y/All; zoom, pan, reset | DONE | Built in `ui/components/chart_canvas.js`; verified high-DPI candlestick + volume rendering, timeframe/period buttons, edge-safe date ticks, wheel zoom, drag pan, reset in headless Chrome. |
| C3 | 3 | SMA 20/50/200, RS line, base marking, pivot, drawing tools, replay | DONE | Built natively with zero new libraries: SMA 20/50/200, RS line toggle (needs benchmark), 20D base box & amber pivot line, Level/Trendline/Range Box drawings (persisted to `breakouts-chart-v2:<pathname>-lines`) + Undo, and bar-by-bar candle Replay (verified `Replay` → `Step`/`Play`/`Exit` in Chrome). |
| C4 | 3 | Stats row: structure, RS and 21D change, 5D range, 5D/prior volume, pivot gap, ADR 20 | DONE | Verified in headless Chrome (`Triggered · Tight`, `RS / 21D Δ: Not available` without multi-symbol benchmark, `5D Range: 3.90%`, `5D / 50D Vol: 0.59×`, `Pivot Gap: +0.11%`, `ADR 20: 1.29%`). |
| C5 | 3 | Right panel, open/close and resizable (bottom sheet on mobile): Financials, Business, Trade Plan, AI Concall | DONE | Verified open/close toggle, desktop drag resizer (`col-resize`), mobile bottom sheet CSS (`390px`), and all 4 tabs in headless Chrome. |
| C6 | 3 | Financials panel: promoter holding, pledge, results, announcements with source links | DONE | Verified in headless Chrome: `Promoter 71.77%`, `Pledge: Not available` (never coerced to 0%), `FII 9.07%`, `DII 13.41%`, quarterly table (no wrapping), and HTTPS-allowlisted announcement links. |
| C7 | 3 | Trade Plan panel: entry, stop, target, quantity from risk amount, notes; saved | DONE | Verified in headless Chrome: auto-calculates shares, position value, stop distance %, illustrative CNC charges (`BC.calcIndianCharges`), and R:R; saves directly to `breakouts-research-v1`. |
| F1 | 4 | Overview and ratios: market cap, P/E, P/B, ROE, ROCE, debt/equity, dividend yield | PARTIAL | Existing MCapital ratios remain date-stamped; annual statements are expanded from PhdSatyam/Phddata where available. Valuation ratios and bank-specific ratios are not universal. |
| F2 | 4 | Quarterly results with YoY and QoQ | DONE | Implemented in `ui/views/fundamentals.js` using exact prior-quarter matching (`shiftQuarter`) and positive-base guards (`mcFull.q` + `live-fundamentals.json`). |
| F3 | 4 | Annual P&L, balance sheet, and cash flow, up to 10 years if available | PARTIAL | v2 now fetches PhdSatyam/Phddata per-symbol JSON (1,270 companies, FY2008-09–FY2025-26), prefers latest available consolidated/standalone basis, excludes flagged years, preserves nulls, and shows CC BY 4.0 attribution. Embedded MCapital data remains fallback; coverage is not universal. |
| F4 | 4 | Trend charts: sales, profit, margins, ROE, ROCE, debt | PARTIAL | Existing trend charts remain; annual borrowings can be derived only when both current and non-current borrowings are present. ROCE/ROIC remains unavailable where validated EBIT and capital-employed inputs are absent. |
| F5 | 4 | Shareholding and pledge history | DONE | Implemented stacked bar + table (`mcFull.h` + live XBRL), promoter pledge (never 0% when missing), and P/E history (`mcFull.p`, corrected from earlier mislabeling!). |
| F6 | 4 | Peer comparison | DONE | Implemented same-group/sector peer table sorted by Market Cap from `india-taxonomy.json` + `mcFull.m` with clickable traversal into Fundamentals/Charts. |
| F7 | 4 | Annual reports, presentations, transcripts, announcements with links | PARTIAL | NSE/BSE portals and AI transcript summaries are integrated, with document/page citations. External GitHub catalogue and AI-summary repositories need licence review; do not copy unlicensed summaries or PDF archives. |
| F8 | 4 | State consolidated vs standalone; different ratios for banks/financials where needed | PARTIAL | Phd annual source labels consolidated/standalone basis. Embedded baseline records can lack basis tags, and bank-specific metrics (GNPA, NNPA, NIM, CASA, CAR) remain unavailable. |
| S1 | 5 | Screener: combine technical and fundamental filters | DONE | Verified in headless Chrome across **3,310 companies** (`mcFull.m` + `mcFull.q` + `mcFull.h` + `india-taxonomy.json` + `daily_picks.json`) with 12 combined filters. |
| S2 | 5 | Presets: breakout ready, VCP candidate, high RS, earnings growth, quality | DONE | Verified all 6 preset buttons (`All NSE` + 5 required presets) render and filter cleanly in headless Chrome (`final_screener_1440_dark.png`). |
| S3 | 5 | Save custom screens; sort, choose columns, export CSV | DONE | Implemented custom screen save/load (`breakouts-custom-screens-v1`), column sort asc/desc, interactive column picker, and CSV export (`BC.toCSV` + `BC.downloadFile`). |
| S4 | 5 | Click row to open chart, with prev/next through results | DONE | Implemented row click → `Router.navigate('charts', { symbol, list: listSyms })` preserving filtered/sorted order for Prev/Next. |
| G1 | 5 | Keep group view's features and data as they are; apply new theme | DONE | Verified in headless Chrome (`final_groups_1440_dark.png`): themed `Industries` (`mcFull.i`, 192 industries), `Taxonomy` (2,950 symbols), and `RS & RRG` (`eod/groups.json`) sub-tabs. Note: default sub-tab choice remains pending `A4` confirmation. |
| I1 | 6 | Get transcripts from official exchange filings or company sites | DONE | Existing `scripts/concalls.py` (BSE `AttachHis`/`AttachLive` + `DIVISLAB`/`ROSSARI` IR sites, respects `robots.txt`); `python3 scripts/test_concalls.py` passed (4/4). |
| I2 | 6 | Generate in GitHub Actions; API key only in repo secrets; never in frontend, logs, or JSON | DONE | `nse-pages.yml` passes `OPENAI_API_KEY` secret only to `scripts/ai_research.py`; code never logs or writes credentials to JSON or frontend. |
| I3 | 6 | Sections: summary, guidance, growth drivers, margins, capex, risks, analyst questions, tone, changes from last quarter, promises vs delivery | DONE | Upgraded `scripts/ai_research.py` to schema `version: 2` with all 10 required sections (preserving `version: 1` compatibility); verified via `python3 scripts/test_ai_research.py` (10/10). Frontend renders all sections in Fundamentals & Charts AI Concall tabs. |
| I4 | 6 | Every point cites document and page; check figures against source | DONE | Every v2 bullet stores `document` URL + validated physical PDF `page`, plus deterministic `verify_figures_against_source()` flags any unverified numbers in `unverified_numbers`. Verified via unit tests. |
| I5 | 6 | No transcript means "Not available"; never summarise from memory | DONE | Verified in both `scripts/ai_research.py` and frontend UI (`Charts` AI Concall tab + `Fundamentals` Docs & Concalls tab) showing `"Not available"` when missing. |
| I6 | 6 | Label as AI generated with date; skip files already processed | DONE | Sets `ai_generated: true`, `generated_at`, `model`, `source_sha256`; `find_pending()` skips matching `version >= 2` + `source_sha256`; frontend displays `AI-generated` badge + date. Verified via unit tests. |
| I7 | 6 | Tell user estimated API cost before running on many companies | DONE | Added `estimate_cost()` + `--estimate-only` CLI flag in `scripts/ai_research.py` (unit tested): `gpt-4.1-mini` ≈ `$0.00976/call` (`8`: `$0.0781`, `100`: `$0.976`, `500`: `$4.88`, `1,000`: `$9.76`). Live batch run not executed (no `OPENAI_API_KEY` secret in VM). |

## Saved User Data Keys to Preserve (Never Delete / Break)
- IndexedDB: `breakouts-eod-v1`, `terminal-research-v1:<...>`
- Cache Storage: `breakouts-eq-checkpoints-v2`
- `localStorage`:
  - `breakouts-research-v1` (notes, watchlist star, entry, stop, theme, story, guidance)
  - `breakouts-commitments-v1` (management guidance tracker)
  - `breakouts-intel-v1` (imported `screenercli` company intel)
  - `breakouts-master-v3` (instrument master overrides)
  - `breakouts-theme` (dark/light preference)
  - `breakouts-portfolio-v1`, `breakouts-portfolios-v2` (portfolio & trade journal)
  - `breakouts-custom-screens-v1`, `breakouts-alerts-v1`, `breakouts-alert-history-v1`
  - `breakouts-fii-deals-v1`
  - `breakouts-index-500` (benchmark override)
  - `breakouts-server-radar-v1`
  - `breakouts-chart-v2:<pathname>`, `breakouts-chart-v2:<pathname>-lines` (chart settings & drawings)
  - `breakouts-swing-v1:<pathname>`
  - `bc-genesis-screens-v1`, `bc-genesis-snapshots-v1`, `bc-genesis-weights-v1`
  - `bc-factor-weights-v1`, `bc-radar-cols-v1`, `bc-sidebar-collapsed`, `bc-chart-left-hidden`, `bc-chart-right-hidden`
  - `market-sector-reference-v1`
- `sessionStorage`: `bc-stock-ctx-v1`

## Proposed Folder Structure (for Phase 1+)
```text
t1/
├── index.html                   # Existing base kept intact for data pipelines until cutover approved
├── ui/                          # New minimal terminal UI (Phase 1+) — clean rebuild, zero patching of old CSS
│   ├── tokens.css               # Section 4 CSS variables (dark default + light), Inter, tabular-nums, 8px grid
│   ├── layout.css               # Top bar, responsive shells (1440/1024/390), bottom sheet, empty/error states
│   ├── core/
│   │   ├── router.js            # Hash/URL router: #/market, #/charts, #/fundamentals, #/screener, #/groups, #/settings/*
│   │   ├── state.js             # Selected symbol, theme, settings, watchlist, persistence adapter (reads old keys!)
│   │   ├── data_adapter.js      # Wraps existing EOD/IndexedDB, live-*.json, mcFull, mcapitalData, concall-index.json
│   │   └── formulas.js          # Pure formulas (reuses existing engines + validated U4/D4/W20/3-day)
│   ├── views/
│   │   ├── market.js            # Phase 2: M1–M6
│   │   ├── charts.js            # Phase 3: C1–C7 (reuses ChartDesk canvas/math with new right panel)
│   │   ├── fundamentals.js      # Phase 4: F1–F8
│   │   ├── screener.js          # Phase 5: S1–S4
│   │   ├── groups.js            # Phase 5: G1 (wraps chosen existing group view in new theme)
│   │   └── settings.js          # Phase 1: Journal, Edge Lab, Tools, Data Health, Backup
│   └── components/
│       ├── topbar.js            # Logo, 5 tabs, global search (Cmd/Ctrl+K), theme toggle, settings button
│       ├── states.js            # Loading, empty, error, stale/source badge helpers
│       └── charts_svg.js        # Lightweight SVG fundamental trend charts — zero new libs
├── scripts/                     # Existing Python pipelines, tests & calculation engines preserved
├── data/                        # Existing committed JSON datasets preserved
├── alpha/                       # Existing Project ALPHA research scripts/reports preserved
├── validation/                  # Existing historical validation pipeline preserved
├── studies/                     # Existing 5-year screener evidence scripts preserved
├── .github/workflows/           # Existing CI/Pages workflows preserved (only updated when approved)
└── TASKS.md
```

## Phased Delivery Plan
1. **Phase 0 (current)**: Audit, `TASKS.md`, branch `ui-rebuild-v2`. Wait for user answers & screenshots.
2. **Phase 1**: New theme tokens (`dark` default + `light`), top bar, 5 URL-routed tabs, global search, shared selected symbol, Settings drawer/views (Journal, Edge Lab, Tools, Data Health, Backup), responsive 1440/1024/390, loading/empty/error states.
3. **Phase 2**: Market tab (M1–M6); MR20 is explicitly skipped, and undefined metrics remain unavailable until their formulas are verified.
4. **Phase 3**: Charts tab (C1–C7) reusing `ChartDesk` canvas/indicators + resizable right panel (bottom sheet on mobile) + saved Trade Plan.
5. **Phase 4**: Fundamentals tab (F1–F8) with honest source/date/basis labels and bank/NBFC ratio handling.
6. **Phase 5**: Screener (S1–S4) with presets, custom screens, column picker, CSV export, chart traversal + themed Groups view (G1).
7. **Phase 6**: AI Concall pipeline upgrade (I1–I7) in GitHub Actions with expanded sections, figure verification, and upfront API cost estimate.

## Phase 7 — External sources, licences and live data

| ID | Task | Status | Verification / notes |
|---|---|---|---|
| X1 | Procure annual fundamentals from open GitHub datasets. | PARTIAL | PhdSatyam/Phddata integrated into v2 as a CC BY 4.0 source; 1,270 companies and 18 fiscal years reported by provider. Full coverage and all fields are not guaranteed. |
| X2 | Review external concall/AI GitHub providers and import only licensed, source-grounded material. | PARTIAL | Current BSE/issuer PDF + AI page-citation pipeline retained. Several public GitHub repositories have no data/code licence; see `docs/EXTERNAL-GITHUB-SOURCE-AUDIT.md`. |
| X3 | Review live NSE MCP and 3–5 minute market snapshots. | BLOCKED | Official free MCP delay is approximately 1–3 minutes, but public caching/storage/redistribution rights are not granted for T1 Pages. Do not publish MCP data until NSE gives written permission. Official paid 1-minute/5-minute snapshot feeds are separate products. |
| X4 | Line-by-line audit of source adapters, data schemas, UI rendering and tests. | IN PROGRESS | Fundamentals, Market/Groups/Screener null handling, FII/DII, EOD, deals, ownership, security master, corporate actions, concall ingestion, PR #50 (`historical_universe_guard`), PR #51 (`index-membership-history.json` deploy + live `data-quality.json` audit UI), and single-terminal cutover (`/` serves unified terminal directly, legacy preserved at `/v1.html`, `/v2.html` redirects, CI extracts standalone `mcfull-baseline.json`/`mcapital-baseline.json` via `scripts/extract_baseline.py`) complete. Market tab adds live `Breadth Internals` + `Breadth Regime Diagnostics` SVG trend and 5-component bars from `eod/breadth.json`. |
| X5 | Corporate-action adjustment safety and unresolved-event diagnostics. | PARTIAL | Audited `corporate-action-review` artifacts: PR #52 + PR #53 (`scripts/adjust_eod.py`) resolved `TCS` (`₹57/sh`), `HONDAPOWER` (`₹3.50/sh`), and all `14` previously under-adjusted compound `&`/shorthand cash dividends (`ABBOTINDIA` ₹656, `PGHL` ₹160, `BAJAJHLDNG` ₹130, `FMGOETZE` ₹94, `DLINKINDIA` ₹27.50, `LINDEINDIA` ₹12, etc.). PR #53 verified `2348` received / `1691` applied / `657` unresolved (`2026-12-23`), with only `3` `unadjusted` in-universe events left (3 non-equity Bonus NCRPS: `SIYSIL` 2×, `TVSHLTD` 1×) plus `65` complex unadjusted (`34` buybacks, `21` rights, `10` demergers) kept unguessed pending official issuer disclosures. |

