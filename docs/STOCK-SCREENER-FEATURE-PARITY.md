# T1 × Stock Screener feature parity

This is a staged adaptation of the public Stock Screener workflows to T1's India-first, NSE-backed static research platform. It is not a wholesale copy of the upstream live application or its infrastructure.

## Architecture boundary

T1 remains a static GitHub Pages application with scheduled GitHub Actions builds. The upstream live app uses a server-backed React/FastAPI/PostgreSQL/Redis/Celery stack. Porting that runtime wholesale would introduce persistent user data, authentication, queues, hosting and operational dependencies that T1 does not currently have. Features that need persistence or background user jobs will first be delivered as read-only daily snapshots and browser-local controls; a server backend is a separate architecture decision.

T1's NSE-backed adjusted/raw EOD history, dated exchange filings, XBRL, shareholding, bulk/block deals, concall evidence and source provenance remain canonical. Upstream software licensing does not establish rights to redistribute underlying third-party market data. The upstream daily-price release is therefore monitored for provenance/freshness only, not mirrored into public T1 data.

## Delivery phases

| Phase | Scope | Acceptance criteria | Status |
|---|---|---|---|
| 0 | Company reference and upstream release monitor | Source revision, SHA-256, freshness metadata; no unauthorized OHLCV mirroring | Merged in PR #2 |
| 1 | StockBee-style India Breadth | Fixed INR eligibility, ±4% movers, 5D/10D ratios, 20-session ±25/±50%, 34-session ±13%, 65-session +25%, T2108, 52-week H/L, ATR extension, dated history and CSV | Published and validated in Pages run #641; 252 sessions. Historical universe still has survivorship limitations. |
| 2 | India Scan | Minervini technical template, CANSLIM technical proxy, 252-session volume breakthrough, setup proxies and custom technical filters | v2 India Scan now consumes EOD scan snapshot and joins validated NSE XBRL quarterly growth where current and year-ago filings match. Annual EPS, institutional sponsorship and listing-date coverage remain unavailable; no fabricated values. |
| 3 | Groups, RRG and Matrix | Canonical seven-horizon RS reused for historical ranks; exact-session alignment; rank checkpoints; RRG methodology and Matrix coverage exposed | EOD Groups/RRG/Matrix snapshot published and validated in #641 (1,543 mapped symbols); v2 Matrix UI now integrated with search, filters, sorting, progressive rows and chart/fundamentals navigation. |
| 4 | Market Health & Exposure | Explainable 0–100 breadth/sector-rotation score, qualitative exposure posture, component contributions, data dates and unavailable-input handling | Published in #641; 32 / Defensive on 2026-12-23 with limited confidence because index trend, distribution days and India VIX are unavailable. |
| 5 | Watchlists and Themes | Browser-local watchlists first; curated theme hierarchy, dated source links and transparent theme confidence | Planned |
| 6 | Alerts and AI research | Deterministic rule alerts from dated snapshots; AI output grounded in retrieved filings/news and linked evidence | Planned |
| 7 | Backtesting and operations | Point-in-time universes, no-lookahead replay, costs/slippage, benchmark comparison, job health and freshness dashboard | Planned |

## Breadth implementation notes

`breadth_engine.js` is a pure deterministic calculation module. It uses adjusted OHLC for return/trend signals and raw close × volume for the local-currency liquidity gate:

- 20-session average traded value ≥ ₹1,00,000
- daily volume ≥ 15,000 shares
- raw reference close ≥ ₹15

The ratios are the sum of up-4% movers divided by down-4% movers, including the current session. Monthly ±25%/±50% signals additionally require the raw close exactly 20 sessions earlier to meet the ₹15 reference-price floor. A zero denominator yields `null`, not zero or infinity. The snapshot carries a formula revision, source EOD version, coverage and explicit methodology notes.

**Historical-universe limitation:** T1 does not yet have a complete dated constituent archive for every past session, and its current NSE EQ-series feed does not yet separately exclude ETFs/non-common instruments. The first static build replays the current NSE EQ-series universe over available historical prices and labels that fact in the output. Those historical rows are useful context, but they are not a survivorship-bias-free breadth backtest. A future point-in-time constituent archive is required before using this history for historical strategy claims.

The snapshot also includes a transparent T1 breadth-only 0–100 regime score: advance/decline (25%), T2108 (25%), 52-week high/low balance (20%), and 5-session/10-session ±4% participation (15% each). It is not presented as the upstream full Market Health & Exposure model because index trend, VIX and distribution-day inputs are not included.

The engine does not claim exact upstream revision parity. It is a T1 India implementation of the documented StockBee-style indicator family; any formula differences, eligibility coverage and session-calendar differences must be validated before replacing existing breadth consumers.



## Groups / RRG / Matrix parity audit

The Groups snapshot now uses the same seven-horizon balanced relative-strength calculation for current and historical rankings. Historical points are tied to an exact exchange session for every constituent; symbols missing that session are omitted from that point rather than silently using a stale close or a different calendar offset. Sector rank changes use explicit 1W/1M/3M/6M checkpoint ranks instead of assuming fixed positions in a five-session sampled history.

The RRG transform retains the upstream documented temporal method: UTC Sunday-origin weekly buckets using the last observation in each week, 5-week EMA, 26-week trailing RS-Ratio z-score, 4-week ROC, 3-week EMA, 13-week trailing momentum z-score, and 80–120 display clamp. The snapshot publishes its formula revision, methodology, universe coverage and the historical-universe limitation.

**Point-in-time membership archive:** each successful EOD Pages build now appends the dated T1 radar universe to a compact delta archive. Same-session rebuilds replace that date rather than duplicate it. Historical group RS uses the archived membership set when a sampled exchange session exists in the archive; sessions before the archive begins explicitly fall back to the current available universe. The snapshot publishes archive start/latest dates, archived-session coverage and the fallback method. T1's original `india-taxonomy.json` classifications remain authoritative; the daily company-master enrichment fills only symbols absent from that taxonomy and its source hash is retained. The server-side Groups builder and browser now use the same merged taxonomy.

**Remaining limitation:** this is not yet a fully survivorship-bias-free constituent backtest. The price-history input still lacks delisted securities and the taxonomy itself is not versioned by date. Archived membership can only constrain symbols with usable T1 price histories. Historical sessions before the archive start still use the current available universe. These limitations remain visible in the snapshot and must not be described as complete point-in-time history.



## Market Health & Exposure implementation notes

The India Market Health snapshot is deliberately a breadth-and-sector-rotation model. It combines the T1 breadth regime (60%), the share of sectors with balanced RS ≥60 (20%), and sector RRG rotation (20%). Missing components are excluded and the remaining weights are normalized; the snapshot publishes every component value, contribution, source date, coverage and formula revision. The qualitative exposure posture is a regime label only, not a target portfolio allocation.

Benchmark 50/200-DMA trend, distribution-day history and India VIX are explicitly unavailable because validated dated index OHLCV/VIX series are not part of the canonical EOD input. They are not estimated from stock breadth or replaced with zero. Historical rows are breadth-only; the sector-rotation components are current-snapshot only. Confidence is therefore labelled limited until the missing official inputs are integrated.



## Release gates

1. Unit tests cover eligibility thresholds, zero denominators, insufficient history, raw/adjusted session alignment and formula revision.
2. Snapshot date must equal the canonical radar EOD date.
3. Build must fail rather than publish an empty or mismatched breadth snapshot.
4. Existing Groups/RRG/Matrix, EOD, company research and filings tests remain green.
5. No feature is described as live if it is only a daily static snapshot.

## Production audit update — 2026-12-23

The first production Pages artifact was successfully published by workflow #641. The current v2 Groups view still renders only Industries, Taxonomy and RS/RRG tabs; Matrix data exists in the EOD snapshot but is not yet exposed in that UI. The current scanner snapshot has zero fundamental and listing-date coverage. See `docs/LINE-BY-LINE-AUDIT.md` for the full artifact-level findings and remaining gates.


## v2 integration update — 2026-12-24

- Matrix is now a first-class Groups sub-tab in v2.
- India Scan is now a first-class Screener mode with quarterly XBRL growth metrics and transparent coverage.
- Legacy home page gains an Advanced Terminal link through the Pages workflow build step.
- Stale EOD universe sessions are skipped without rolling back the newer archive.
- Deployment validation is pending for the integration branch.
