# Phase 4 — Fundamentals coverage and source audit

Branch: `rebuild/phase-0-audit`

## Current implementation

The company dossier is implemented in `scripts/company_encyclopedia.js`. It reads:
- `./data/live-fundamentals.json` for exchange-filing-derived statement snapshots, compact quarterly history, and ownership history.
- `./data/annual/<SYMBOL>.json` first, then the configured public annual-history repository, for annual revenue, profit, EPS, CFO, assets and equity arrays with explicit basis fields and flagged-year exclusions.
- Existing company-master crosswalk for identity, sector and industry classification.
- Existing exchange filing URLs for source documents.

The UI includes:
- Reported latest quarter, YTD, latest full-year and TTM P&L rows where present.
- Quarterly filing history (up to 20 source rows in the adapter); blank metrics remain blank.
- Annual revenue/profit/EPS/CFO, annual growth, selected balance-sheet values and derived ROE/ROA/net margin where the inputs exist.
- Ownership history with canonical period de-duplication, promoter/FII/DII/public buckets and source filing links.
- Explicit basis/source labels on available records and links to issuer/exchange filings.
- Company profile, business, peer, valuation and other dossier sections with clear unavailable states where no source record exists.

## Material coverage gaps

1. There is no complete, consistently classified ten-year annual P&L + balance sheet + cash-flow dataset for every listed company. The available annual source exposes only a subset of metrics; it does not reliably provide debt, cash, current liabilities, capex, EBIT or capital employed.
2. Quarterly filing history is not uniformly populated for every symbol and does not guarantee 12–20 comparable periods. Some compact records omit PBT or other metrics; only the latest statement record may carry a direct XBRL URL.
3. Current annual ratio calculations are limited to the supplied fields and must not be represented as exchange-verified ROE/ROCE. ROCE is unavailable without validated EBIT and capital-employed schedules. Bank/financial-company ratio models are not complete.
4. Peer comparison depends on verified taxonomy and comparable reporting basis. No universal peer dataset with consistent metrics and periods is available.
5. The dossier links to annual reports, presentations, transcripts and announcements where possible, but it does not yet guarantee a complete document archive for every company.
6. No value should be filled from a third-party profile when the basis, period, unit or source cannot be validated. Missing values remain unavailable.

## Release decision

The dossier is useful as a source-labelled partial research view, but Phase 4 must not be marked complete. Do not add invented ratios, extrapolate missing quarters, or silently mix consolidated and standalone figures. To close the remaining tasks, the project needs a verified, permitted source pipeline for full statements and comparable peer data, plus bank-specific calculations and broader document indexing.

## Verification

- Source adapters and renderers inspected in `scripts/company_encyclopedia.js`.
- Existing CI includes company-dossier and terminal browser coverage through `scripts/test_eod.py` → `scripts/test_terminal_ui.py`.
- Runtime/CI status is tracked in PR #32; no claim of completion until the current workflow passes.
