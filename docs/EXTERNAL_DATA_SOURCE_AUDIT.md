# External research-data source audit

Reviewed: 2026-12-25

This register distinguishes reusable code from permission to redistribute the underlying financial data and issuer documents. A GitHub repository's MIT/Apache licence normally covers its code, not third-party datasets, exchange content, issuer PDFs, or a hosted API's commercial terms.

## Integrated in T1

| Provider | Content | Licence / rights | T1 use |
|---|---|---|---|
| [PhdSatyam/Phddata](https://github.com/PhdSatyam/Phddata) | Annual P&L, balance sheet and cash-flow extracts for 1,270 NSE companies (FY2008-09–FY2025-26); BRSR for 1,234 companies (FY2022-23–FY2025-26) | Dataset CC BY 4.0; site code MIT. Underlying issuer reports remain issuer property. | Per-company annual statements and BRSR are loaded from pinned revision `51a6909436220536e7aedf91bcf1d3624b80776c`. The provider flags about 7% of company-year financial records on plausibility checks; values are extracted, unaudited and require source-report verification. |
| [prasoonvj-del/concalls](https://github.com/prasoonvj-del/concalls) | Published company concall summaries and associated official transcript links | No repository reuse licence declared at review. | T1 indexes and links to pinned upstream summaries; no local AI generation and no summary mirroring. |
| [Nirav846/myra](https://github.com/Nirav846/myra) | Smart-money-concept calculation ideas | MIT code | Adapted SMC features in T1; no third-party dataset copied. |
| [aditya-jha/nse-historical-membership](https://github.com/aditya-jha/nse-historical-membership) | Historical index membership | CC0-1.0 data (coverage gaps remain) | Existing PIT membership pipeline; gaps are not silently filled. |
| [prathmeshgupta/nifty-pit-universe](https://github.com/prathmeshgupta/nifty-pit-universe) and [nse-security-master](https://github.com/prathmeshgupta/nse-security-master) | Monthly Nifty 500 PIT reconstruction and NSE symbol/ISIN identity data | MIT declared by providers | Existing PIT universe and identity pipeline; reconstruction and coverage limits remain disclosed. |
| [marketcalls/india-index-pit-universe](https://github.com/marketcalls/india-index-pit-universe) | ISIN-linked symbol trading spans for stocks represented in 41 tracked Indian indices; pinned revision contains 1,334 observed ISIN-linked spans across 1,201 ISINs (2014-08-01–2026-11-27). | MIT declared for dataset and code. | Imported as a separate PIT identity source. Only rows with explicit ISIN and observed inclusive trading dates are used; 188 unkeyed alias rows and 7 ISIN rows without observed trading dates are excluded from identity resolution. It is not a complete all-NSE archive and does not fill dates outside a verified span. |

## Existing pipeline inputs with unresolved data-use terms

These sources are already used by the current scheduled Pages build. Their absence of an explicit repository data licence is recorded as an unresolved rights/provenance issue; the fact that files are publicly downloadable does not make them open-licensed.

| Provider | Current pipeline use | Licence / risk |
|---|---|---|
| [SandeepMandhan/ekdost-nse-data](https://github.com/SandeepMandhan/ekdost-nse-data) | Current EOD raw bhavcopy and corporate-action mirror input for the scheduled EOD build. | No repository licence detected; README contains only a project heading. Underlying files appear to mirror NSE exchange reports, but no separate redistribution permission was established. Treat as an unresolved rights issue; do not describe this as an open-licensed feed. |
| [xang1234/stock-screener](https://github.com/xang1234/stock-screener) | Published company reference CSV imported into the T1 site. | Repository code licence is Apache-2.0; data-specific redistribution rights for the company CSV were not independently verified. Preserve attribution and treat data rights as unresolved pending confirmation. |

## Link-only / not mirrored

| Provider | Potential value | Why T1 does not import the data |
|---|---|---|
| [0vatsa/corporate_disclosures](https://github.com/0vatsa/corporate_disclosures) | Quarterly investor presentations and conference-call transcript PDFs for NSE companies, Jan 2011–Dec 2023; README describes about 75 GB in 25 SQLite databases. | No repository data-reuse licence declared; issuer/provider document rights remain. T1 links to the original archive only. |
| [mnshah3/zen](https://github.com/mnshah3/zen) | Large NSE filing, quarterly XBRL, price and point-in-time research archive. | No repository licence declared at review. Useful as a research/validation reference, not a redistribution source. |
| [aswinv90/indian-market-historical-data](https://github.com/aswinv90/indian-market-historical-data) | Broad NSE/BSE historical prices, indices, corporate actions, FII/DII and macro datasets. | Custom personal/non-commercial/educational research licence only; not MIT/Apache. The Pages workflow currently copies its licence notice into the published site but does not consume or publish its price dataset. Do not repurpose the data for commercial products or trading systems without written permission. |
| [prasoonvj-del/concalls](https://github.com/prasoonvj-del/concalls) | Published summaries. | Summary text remains upstream; T1 uses source links only. |
| [CalibriSize11/screener_document_downloader](https://github.com/CalibriSize11/screener_document_downloader) | Local retrieval of annual reports, quarterly results, presentations and transcripts from Screener/BSE. | No repository licence declared. Its README says documents remain the property of issuers, exchanges and providers. Scraper code does not grant document redistribution rights. |
| [tapariapurv/indian-stock-data-hub](https://github.com/tapariapurv/indian-stock-data-hub) | Local archive/search and extraction of filings, transcripts and quarterly/annual financials. | MIT code, but fetched issuer and provider documents retain their own rights. Do not mirror its local archive as a T1 dataset. |
| [G-Majumder/indstocks](https://github.com/G-Majumder/indstocks) | Python wrappers for Indian market data, statements and research sources. | MIT code; aggregated upstream data rights and terms are separate and not established for T1 redistribution. |
| [Sampad-Hegde/Bharat-SM-Data](https://github.com/Sampad-Hegde/Bharat-SM-Data) | Python scrapers for Moneycontrol, Tickertape, Screener and NSE data. | Apache-2.0 code; no blanket rights to republish scraped provider datasets. Not imported into the public static site. |

## Authenticated / service-dependent provider

| Provider | Potential value | Integration boundary |
|---|---|---|
| [DalalOS](https://github.com/BeyondNoww/DalalOS-Indian-Stock-Research) | Hosted REST/MCP: company financials, shareholding, events, documents, corporate actions, FII/DII and quotes; response envelopes include source and freshness. | MIT client code, but hosted service requires OAuth/API credentials, has plan/history limits and separate service terms. Do not put a user key in browser code or public GitHub. A server-side secret and permitted service plan would be needed for unattended T1 ingestion. |

## Explicitly restricted for the public T1 site

- [Official NSE MCP](https://www.nseindia.com/nse-mcp): NSE says the MCP data is for informational/learning purposes and not for commercial exploitation, real-time trading, investment advice or commercial products. Do not wire this feed into the public T1 product without written permission covering the intended use. The advertised 1–3-minute delay is not a blanket redistribution licence.
- Do not represent unofficial scrapers, public GitHub repositories, or static snapshots as a licensed live market-data feed.
- MR20 is excluded.

## Acceptance rules for future providers

1. Verify the exact repository commit, code licence, dataset licence and upstream document rights independently.
2. Prefer primary exchange/issuer source URLs and preserve the original filing date, source, reporting basis and page references.
3. Pin source revisions; record retrieval time, source as-of time, coverage and any provider quality flags.
4. Validate schema, symbols/ISIN mapping, units, duplicate periods, standalone/consolidated basis and financial plausibility.
5. Keep missing or rejected values missing; never silently coerce them to zero or infer corporate-action adjustment factors.
6. Never publish credentials in browser bundles, static JSON, logs or Git history.
7. A source is not considered integrated merely because a link or scraper has been added. Integration requires automated refresh, provenance, tests, stale/failure reporting and production verification.
