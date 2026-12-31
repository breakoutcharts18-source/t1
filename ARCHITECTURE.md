# Breakout Charts T1 — Project Genesis Architecture

> Unified Indian cash-equity intelligence, research, screening, charting, and quantitative validation terminal.
> Live deployment: `https://breakoutcharts18-source.github.io/t1/` · Canonical repo: `breakoutcharts18-source/t1` (rollback tags: `pre-alpha-v2`, `pre-genesis-v1`).

## 1. Functionality Inventory (Audit Classification)

| Status | Module / Capability | Notes |
| --- | --- | --- |
| **A — Preserve** | `scripts/refresh_live_data.py` + 4× daily GitHub Actions (`nse-pages.yml`) | Zero-cost live EkDost announcements/events + NSE XBRL quarterly results, SHP, and promoter pledges into `_site/data/live-*.json`. |
| **A — Preserve** | `scripts/intelligence_engine.js` (`BCIntel`) | Unified Wilder RMA/ATR/ADX, ADR20%, BB/KC Squeeze, MFI(14), OBV 60D divergence, UDVR, Pocket Pivot, 12-factor scoring, regime detection, grounded Q&A. |
| **A — Preserve** | `scripts/smart_money.js` + `scripts/chart.js` | Candlesticks, D/W/M timeframes, EMA/SMA, RSI/MACD/ADX/MFI, BB/KC/VWAP, BOS/CHoCH/OB/FVG/Sweeps/Pivots. |
| **A — Preserve** | `scripts/edge_bt.js`, `scripts/trade_lab.js`, `scripts/trade_lab_ui.js` | 5-strategy backtester + Edge Lab modal with equity/drawdown SVGs and conservative cost/fill assumptions. |
| **A — Preserve** | `scripts/sector_rotation.js`, `scripts/smart_radar.js`, `scripts/portfolio_desk.js`, `scripts/compare_desk.js`, `scripts/flows_desk.js`, `scripts/alerts_briefing.js`, `scripts/intel_desks.js`, `scripts/alpha_view.js`, `scripts/today_desk.js` | Existing analytical workspaces; preserved with zero data loss and `#deskNav` order invariant intact. |
| **B — Redevelop / Unify** | `scripts/upgrade_core.js` + `scripts/upgrade_shell.js` | Added persistent **`BC.ctx` Stock Context**, docked **`#bcCtxBar`** (`← Back to list`, `‹ Prev / Next ›`, `Chart | Research | Compare | ★`), `pushState`/Back-Forward history, workspace-grouped rail (`Market / Discovery / Research / Quant & Risk / System`), and upgraded `⌘K` search across live tape + MCapital 3,309 companies + sectors + workspaces. |
| **B — Redevelop / Unify** | Cross-module stock list handoff (`sector_rotation.js`, `smart_radar.js`, `research_hub.js`, `flows_desk.js`, `genesis_2x.js`) | Clicking any stock locks its filtered/sorted list context so users walk sector → stock → Research → Chart → Next stock seamlessly without losing filters. |
| **C — Fixed (Prior + Current)** | `datahealth` horizontal clipping, `research_hub.js` live XBRL overlay wiring, `BC.openStock` dead-end on non-tape symbols | Non-tape symbols route cleanly to Research Hub (`#hub`) Company Deep Dive instead of showing a dead-end toast. |
| **D — Avoided / Excluded** | Futures/option contract trading, crypto, paid LLM/API wrappers, synthetic index quotes | Strictly outside mandate; never fabricated or stubbed. |
| **E — Built New** | **`scripts/genesis_2x.js` (`#genesis` — 2X Winner Discovery Engine)** | Transparent, all-NSE (~3,309 cos) multi-pillar asymmetric discovery engine (Growth, Quality, Valuation, Technical, Risk/Exclusion) with data-confidence % badge, saved screens, dated snapshot forward-tracking log, and full evidence/invalidation drawer. |
| **E — Built New** | **`scripts/groups_engine.js` + `groups_suite.js` (`#groups` — Stock Screener Groups & Market Lab Sector Map)** | Ported from `xang1234/stock-screener` (Apache-2.0) + `heysanjeevv/market-lab` (MIT): 18-col balanced-horizon RS Table, `1W/1M/3M/6M` Movers, Temporal Double Z-Score RRG (Catmull-Rom splines, drag-to-zoom, hover dimming, label collision avoidance), Stock Matrix (`Grid` + circle-packed `Clusters`), `india-taxonomy.json` (2,949 symbols / 27 sectors / 175 groups), Group Detail Modal (log-scale Rank History + 2-col 6M Charts Grid), Horizon Bubble Sector Map + Radial Mind-Map, and Breadth `±4%` Attribution. |
| **E — Built New** | **`scripts/swing_lab_engine.js` + `swing_lab_view.js` (`#swinglab` — 23-Strategy Swing Lab)** | Ported from `heysanjeevv/market-lab` (MIT): all 23 long-only CNC strategies, 7 exit rules, ~0.34% Indian delivery cost model, VCP forming-pattern radar, ₹10L 10-slot portfolio simulator with cash regime bands, 5-dimension stock profile breakdown, IS/OOS leaderboard, and SMC + R:R trade overlay chart modal. |
| **E — Built New** | **`scripts/smart_tape_view.js` (`#smartmoney` — EOD Smart Money Tape & Replay)** | Adapted from `heysanjeevv/market-lab` (MIT): sector chips, beads move distribution, waterfall bars, 4-column ranked SMC tiles, top-20 BOS/CHoCH/sweep event log, and Play/Pause/1×–8× historical EOD session replay. |
| **E — Built New** | **`scripts/research_note.js` + `market_lab_data.js` + `brokers_view.js` (`#brokers`)** | Plain-language Note & SWOT tab in `#hub` powered by 124 basic industries & 11 macro factors; read-only 12 Indian broker setup guides (zero keys collected on GitHub Pages); optional full local Python runner bundled in `local-companion/market-lab/` (excluded from Pages deploy). |

The [Intraday workspace](docs/INTRADAY.md) screens cash prices of equities with listed NSE futures. Its delayed observations and indicators stay separate from daily swing rankings.

## 2. Layered System Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Presentation Shell (upgrade_shell.js + upgrade.css)                     │
│  • Grouped Left Rail (Market · Discovery · Research · Quant · System)   │
│  • Sticky Header (⌘K Command Palette · Watchlist · Theme · Sync)        │
│  • Persistent Stock Context Strip (#bcCtxBar: Back · Prev/Next · Pivot) │
│  • #hubView Route Host (pushState / popstate) + Legacy Chart Terminal   │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼─────────────────────────────────────┐
│ Shared Core & Intelligence Layer                                        │
│  • upgrade_core.js (BC): BC.ctx, BC.openStock, BC.getMcSnapshot,        │
│    BC.ensureLiveOverlays, sector rotation, sizing, CSV/storage helpers  │
│  • intelligence_engine.js (BCIntel): OHLCV indicators, SMC, 12-factor   │
│  • genesis_2x.js (BCGenesis): 5-pillar all-NSE scoring, risk flags      │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼─────────────────────────────────────┐
│ Automated Data Infrastructure (GitHub Actions · 4× Daily · $0/mo)       │
│  • daily_picker.py → _site/data/daily_picks.json (EkDost EOD bhavcopy)  │
│  • refresh_live_data.py → _site/data/live-events.json (EkDost + Desk)   │
│                         → _site/data/live-fundamentals.json (NSE XBRL)  │
│  • concalls.py → _site/data/concall-index.json                          │
│  • Private TejHQ CAS → alpha/reports/data_health.json (local, sealed)   │
│  • MCapital 2026-12-13 snapshot → baseline balance-sheet ratios         │
└─────────────────────────────────────────────────────────────────────────┘
```

## 3. Data Sources, Freshness & Honest Limitations

| Dataset | Source | Cadence | Limitations |
| --- | --- | --- | --- |
| Live EOD / Daily Picker | `SandeepMandhan/ekdost-nse-data` | 4× daily cron | Mirror latency; browser tape starts on clearly labeled Sample until synced. |
| Live Events & Filings | EkDost `ann.csv` / `events.csv` + `NSE-fundamentals-desk` | 4× daily cron | Up to 4,500 deduped recent/upcoming exchange-published filings. |
| Quarterly Financials & SHP | Official NSE XBRL via `NSE-fundamentals-desk` | 4× daily cron | Consolidated preferred; `Retail / Other = max(0, 100 - prom - fii - dii)`. No cash-flow statement (CFO/FCF) or EV/EBITDA in public feed. |
| Promoter Pledges | EkDost `pledge/pledge.csv` | 4× daily cron | Only reported rows shown; missing rows are never treated as 0%. |
| Balance-Sheet Ratios | MCapital baseline (`2026-12-13`) | Static baseline | Supplies `ROE`, `ROCE`, `D/E`, `P/E`, `P/B`, `Div Yield`, `Market Cap` (3,309 cos) until replaced by an automated balance-sheet XBRL parser. |
| Benchmark Indices | Not bundled | — | No free unauthenticated real-time Nifty/Sensex index API; never fabricated. |
| Historical Research Archive | Private local TejHQ Parquet | Local only | Never committed to GitHub; `2024-01-01+` holdout remains sealed. |

## 4. Security & Persistence
- Zero API keys or secrets in frontend code or Git history.
- Personal watchlists, journal entries, portfolios, saved 2X screens, and dated snapshot logs stay strictly in browser `localStorage` / IndexedDB (never sent to servers).
- Strict HTTPS NSE/BSE URL allowlists on all external filing links.
- Service worker (`sw.js`) caches only app shell (`bc-shell-v8`); dynamic JSON overlays fetch `cache: 'no-store'`.
