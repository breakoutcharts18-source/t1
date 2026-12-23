# External GitHub data-source audit

Checked: 2026-12-23  
Scope: fundamentals, filings, ownership history, concall transcripts, AI analysis and NSE MCP.

## Approved / usable with attribution

| Provider | What it contributes | Licence / terms | T1 decision |
|---|---|---|---|
| [PhdSatyam/Phddata](https://github.com/PhdSatyam/Phddata) | Annual financial statements for 1,270 companies, FY2008-09 to FY2025-26; core and detailed P&L, balance sheet, cash flow; consolidated and standalone. | Data CC BY 4.0; code MIT. Underlying issuer annual reports remain issuer property. | Integrated in `scripts/company_encyclopedia.js`; raw JSON is fetched from GitHub, not copied into the T1 repository. The UI now renders up to ten most recent unflagged years of detailed statements and provides source/licence attribution. |
| [aditya-jha/nse-historical-membership](https://github.com/aditya-jha/nse-historical-membership) | Point-in-time index membership, F&O membership, shareholding history and EOD data. | Code MIT; data CC0 per repository README. | Existing ownership-history adapter uses the shareholding archive. Keep its separate source and period labels. |
| [xang1234/stock-screener](https://github.com/xang1234/stock-screener) | Company identity/classification and daily price publication metadata. | Apache-2.0 repository licence. | Existing company-master sync uses the identity/classification CSV only; do not treat it as a fundamentals feed. |

## Useful code, but not an independent data licence

| Provider | Finding | Decision |
|---|---|---|
| [JS12540/concall-parser](https://github.com/JS12540/concall-parser) | MIT parser; uses Groq NLP credentials and its result schema does not guarantee T1's page-level citations. | Do not replace T1's evidence pipeline. Revisit only as a separately tested optional parser. |
| [tapariapurv/indian-stock-data-hub](https://github.com/tapariapurv/indian-stock-data-hub) | MIT application code that downloads issuer filings and uses optional local/hosted AI. | Useful implementation reference; not a blanket licence for underlying exchange/issuer documents or third-party site access. |

## Do not copy or redistribute until rights are clarified

| Provider | Finding | Decision |
|---|---|---|
| [0vatsa/corporate_disclosures](https://github.com/0vatsa/corporate_disclosures) | Describes a 75 GB archive of transcripts and presentations, hosted via Google Drive; no data licence found in repository. | Do not ingest or redistribute its PDF corpus without permission. |
| [samyakjain0606/awesome-stock-skills](https://github.com/samyakjain0606/awesome-stock-skills) | Research/fetch skills, but no repository LICENSE file found in inspected default branch. | Do not copy code until a licence is supplied. |
| [prasoonvj-del/concalls](https://github.com/prasoonvj-del/concalls) | Public concall index and AI summaries; no repository LICENSE file found. T1 currently uses it as discovery metadata, then fetches and validates the underlying BSE/issuer PDF. | Do not copy its AI summaries or bulk corpus. Retain as a discovery dependency under source-rights review; preserve direct source PDF provenance. |
| [vs916491-maker/NSE-fundamentals-desk](https://github.com/vs916491-maker/NSE-fundamentals-desk) | Public JSON mirror built from NSE feeds/XBRL; no repository LICENSE file found. | Existing ingestion dependency needs explicit rights/terms review before treating its data as licensed for redistribution. |
| [SandeepMandhan/ekdost-nse-data](https://github.com/SandeepMandhan/ekdost-nse-data) | Public NSE-derived data mirror; no repository LICENSE file found. | Existing ingestion dependency needs explicit rights/terms review. |
| [BeyondNoww/DalalOS-Indian-Stock-Research](https://github.com/BeyondNoww/DalalOS-Indian-Stock-Research) | Public MIT-licensed documentation/client repository, but hosted service data is governed by separate terms and plan limits; backend ingestion is not open. | Not a free open-data source; do not rely on it as a no-cost public feed. |

## NSE MCP live data decision

Official NSE documentation describes the CM market MCP as delayed approximately 1–3 minutes, not tick-by-tick or order-book data. It exposes useful live market snapshots and market breadth/movers tools. However, NSE states that MCP access is for informational/learning purposes, not commercial use, and does not grant a right to commercially exploit, store, publish or redistribute the data. T1 is a publicly hosted GitHub Pages application.

**Decision:** no MCP response is committed, cached into public JSON, or served to all site visitors until NSE provides written permission covering automated retrieval, caching/storage, derived calculations and public display. The official paid 1-minute/5-minute snapshot products are a separate commercial feed and are not the same as the free MCP endpoint. See `docs/NSE-MCP-SOURCE-ASSESSMENT.md`.

## Current pipeline risks to resolve

1. `scripts/refresh_live_data.py` consumes public JSON from NSE Fundamentals Desk and EkDost, neither of which exposed a repository data licence during this review. Keep source metadata and do not expand redistribution until terms are confirmed.
2. `scripts/concalls.py` consumes discovery metadata from prasoonvj-del/concalls, whose repository licence was not found. The PDF evidence itself is fetched from BSE/issuer hosts and validated by issuer, period and SHA-256.
3. A GitHub repository being public does not make its dataset open-licensed. Record code licence, data licence, upstream source terms, update cadence, coverage and field-level provenance independently.
4. Preserve all existing source precedence and fallback behaviour unless the new provider passes symbol, period, unit, basis, freshness and duplicate checks.

## Verification performed

- Inspected repository metadata, default-branch README and LICENSE files where present.
- Inspected one PhdSatyam/Phddata RELIANCE sample: `years`, `b.standalone` / `b.consolidated`, core `k` arrays, detailed `x` arrays and flagged-year `o` lists.
- Inspected the provider's `about.html` quality notes: approximately 7% company-years flagged; sample match rates 96.7% overall, 94.8% NBFC and 83.5% bank; matching a value does not prove its unit is correct.
- This is a source and integration review, not a claim that every external issuer filing has been independently rechecked.
