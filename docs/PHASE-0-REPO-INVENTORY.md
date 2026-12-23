# Phase 0 — Repository and feature inventory

Audit date: 23 December 2026  
Baseline: `main` at `7752e0ca5de007408e0d35e007fe7577f1129656`  
Repository inventory: 287 tracked files across 11 root files, 148 scripts, 60 local-companion files, 30 ALPHA research files, 14 validation files, 4 data files, 9 docs, 3 studies, 3 icons, 3 workflow/config files, 1 app stylesheet and 1 license.

## Published GitHub Pages entry points

| Page | Purpose | Scope |
|---|---|---|
| `index.html` | Main T1 Indian equity terminal; monolithic source document (~8.1 MB) | Primary redesign target |
| `alpha-lab.html` | Aggregate-only quantitative swing research console | Separate research page; preserve |
| `manifest.webmanifest` | PWA metadata | Preserve |
| `sw.js` | Service worker / offline and cache behaviour | Preserve and regression-test |

The four local companion web pages (`local-companion/market-lab/web/index.html`, `lab.html`, `sector.html`, `smart.html`) belong to the separate local Python application, not the GitHub Pages terminal.

## Main terminal workspaces and features

The current shell's route registry and More-workspaces registry expose the following feature areas:

| Existing workspace / route | Features and engines |
|---|---|
| Today / Overview | Market snapshot, daily briefing, regime, market breadth, daily picks |
| Sectors | Sector rotation, sector rank, group/industry mapping |
| Groups | Group table, balanced RS, RRG, Matrix/Grid/Clusters, Sector Map, Breadth, Scan and Health |
| Radar | Stock universe, technical scan, watchlists, filters and result navigation |
| Alerts | Alerts briefing, custom alert/screen logic |
| Company Dossier (Hub) | Company research, financials, filings, shareholding, pledges, announcements, notes |
| Chart Terminal (Scan route) | OHLC chart, studies, replay and selected-stock context |
| Smart Money | Market structure, BOS/CHoCH, order blocks, fair-value gaps, liquidity sweeps and replay |
| Flows | FII/DII activity and institutional flow research |
| Events | Corporate events, announcements and catalyst tags |
| Briefing | Market/company intelligence summaries |
| Genesis 2X | Technical/fundamental discovery and growth-catalyst research |
| ALPHA | Quantitative swing research, aggregate evidence and sealed holdout reports |
| Compare | Stock/series comparison and correlation tools |
| Assistant | Research assistant / company context |
| Swing Lab | Setup scans, strategy backtests, sizing, replay and portfolio simulation |
| Portfolio | Portfolio tracking and risk analytics |
| Brokers | Broker references / broker-related views |
| Data Health | Production data quality, coverage and pipeline diagnostics |
| Edge Lab | Trade-edge analysis, backtests, validation and optimizer |
| Journal | Saved trades, tags, notes and journal reporting |
| Tools / data menu | Import, source checks, backup/storage, diagnostics and related utilities |

The new five-tab navigation maps to existing primary routes: Market → `today`, Charts → `scan`, Fundamentals → `hub`, Screener → `radar`, Groups → `groups`. Secondary routes remain reachable from Settings; this is a navigation consolidation, not feature deletion.

## Script and engine inventory

The 142 files under `scripts/` fall into these functional families:

- Build and integration: `apply_theme.py`, `apply_upgrade.py`, `apply_eod.py`, `apply_swing.py`, `apply_insights.py`, `apply_studio.py`.
- EOD / universe / ingestion: `prepare_eod.py`, `adjust_eod.py`, `build_eod.mjs`, `security_universe.cjs`, `build_universe_history.cjs`, `refresh_live_data.py`, `refresh_nse_security_master.py`, `sync_stock_screener_company_master.py`.
- Market and breadth: `breadth_engine.js`, `market_health_engine.js`, `market_lab_data.js`, `today_desk.js`, `intelligence_engine.js`, `sector_rotation.js`.
- Groups / RS: `groups_engine.js`, `groups_suite.js`.
- Charts / scanner / radar: `chart.js`, `scan_engine.js`, `daily_radar.js`, `radar_view.js`, `screen.js`, `screen_ui.js`.
- Fundamentals / company research: `research_hub.js`, `research_panels.js`, `filing_data.js`, `filing_desk.js`, `company_encyclopedia.js`, `research_note.js`.
- Concall and AI: `concalls.py`, `call_reader.py`, `call_insights.js`, `call_panels.js`, `ai_research.py`.
- Institutional flows and deals: `refresh_fii_dii.py`, `fii_flows.js`, `flows_desk.js`, `refresh_deals.py`, `refresh_ownership_history.py`.
- Technical / smart money: `smart_money.js`, `smart_radar.js`, `smart_tape_view.js`.
- Trading / portfolio / quantitative: `swing_engine.js`, `swing_desk.js`, `swing_lab_engine.js`, `swing_lab_view.js`, `trade_lab.js`, `tradebook.js`, `edge_bt.js`, `portfolio_desk.js`, `performance_view.js`, `brokers_view.js`.
- UI / shell / service worker: `upgrade_core.js`, `upgrade_shell.js`, `upgrade.css`, `workspace.css`, `onboarding.js`, `pwa.js`.
- The remaining files are research adapters, utility code and automated regression tests.

## Separate local companion (not the Pages application)

`local-companion/market-lab/` is a separate MIT-licensed local Python dashboard. Its README documents 12 broker integrations, local broker API key storage, live read-only price feeds, intraday 1m/5m/15m/60m charts, 39 strategy backtests, Smart Money recording/replay, sector map, news tagging and company lookup. It has separate `lab/`, `sm/`, `sx/` engines and four web pages. Its README explicitly says it is excluded from GitHub Pages deployment. It will not be merged into the static Pages UI or have its local credentials/storage modified.

## External data source families found in code and documentation

| Source family | Used for |
|---|---|
| NSE bhavcopy mirror / EkDost data | EOD OHLCV and personal price-sync input |
| NSE official XBRL and corporate filings | Quarterly financials, shareholding, pledge, announcements and corporate actions |
| BSE corporate filings / issuer sites | Additional filings, announcements and source documents |
| NSE security master | Exchange symbol/series/ISIN mapping |
| Stock Screener India company-master data | Company reference master |
| xang1234/stock-screener `india-deep.csv` (Apache-2.0) | Industry / group taxonomy baseline |
| MCapital | Static fundamentals snapshot and the partial deal seed |
| TejHQ / pinned historical archive | Private historical research archive; only aggregate research reports are published |
| Public concall transcript repository plus official exchange/issuer PDFs | Transcript discovery and source-linked concall evidence |
| Yahoo Finance quote/history adapter | Optional/fallback/local-companion market history; not a substitute for validated exchange data |
| Google News RSS and Wikipedia | Local-companion news/company context only |

## Build and deployment

- GitHub Actions build the Pages artifact and run data refresh / validation workflows.
- `scripts/apply_upgrade.py` assembles the production terminal by embedding modules into the monolithic HTML.
- `scripts/apply_theme.py` adds the optional theme and user-facing controls and then invokes the upgrade installer.
- The EOD build creates generated JSON outputs under the Pages artifact; those outputs are not all tracked in the source repository.
- Existing tests cover EOD adjustment, data quality, XBRL ingestion, FII/DII, deals, ownership, concalls, scanner, Groups, Market Health, Swing Lab, Edge Lab and browser UI.

## Audit limitations

This is a full tracked-file and page/feature inventory with focused inspection of the production shell, major data engines, ingestion code, workflows, audit reports and local-companion documentation. It is not a line-by-line review of every one of the 287 tracked files. The local-companion implementation and all automated test fixtures have not yet been read end-to-end. A1 remains open until those remaining files are reviewed; the local companion itself remains out of scope for the Pages redesign.
