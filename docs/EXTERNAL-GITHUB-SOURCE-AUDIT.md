# External GitHub source audit

Checked: 2026-12-24  
Scope: annual fundamentals, ownership history, company reference data, concall transcripts and AI summaries.

## Integrated / usable with attribution

| Provider | Contribution | Licence / caveat | T1 decision |
|---|---|---|---|
| [PhdSatyam/Phddata](https://github.com/PhdSatyam/Phddata) | Annual statements for 1,270 companies, FY2008-09 to FY2025-26; EPS, core metrics and detailed P&L, balance sheet and cash flow. | Data CC BY 4.0; code MIT. Underlying issuer annual reports remain issuer property. Provider reports about 7% of company-years flagged and warns of bank/unit quality issues. | Existing per-symbol Fundamentals lookup remains. A separate pinned CI import now extracts only annual EPS values and the latest consecutive unflagged FY pair into `data/annual-eps-history.json`, with attribution, source links and quality caveat; the full source corpus is not published. |
| [xang1234/stock-screener](https://github.com/xang1234/stock-screener) | Company master/taxonomy and daily-price publication metadata. | Apache-2.0 repository licence. | Existing CI import uses company reference data; not treated as a financial statement source. |
| [aditya-jha/nse-historical-membership](https://github.com/aditya-jha/nse-historical-membership) | Historical index membership and shareholding archives. | Code MIT; data CC0 per repository README. | Existing ownership history integration remains source-labelled. |
| [aditya-jha/nse-historical-membership](https://github.com/aditya-jha/nse-historical-membership) — index history | Point-in-time membership intervals for 41 NSE equity indices, including Nifty 500, derived from dated NSE Indices press releases and snapshot floors. | Data CC0-1.0 in `LICENSE-DATA`; code MIT. Upstream documents index-specific independent-list coverage and gaps. | Integrated as a separate, pinned `data/index-membership-history.json` feed; never substituted for the all-common-equity universe. Nifty 500 source coverage is 20/21 independent list matches with a documented 42-month longest gap (2015-03 to 2018-10); historical results must retain this caveat.
| [tietiy/nse-fii-dii-daily](https://huggingface.co/datasets/tietiy/nse-fii-dii-daily) | Historical daily FII/FPI and DII cash activity. | CC BY 4.0. | Existing FII/DII backfill uses this licensed dataset; latest session is fetched separately from NSE via nselib and takes precedence. |

| [PhdSatyam/Phddata](https://github.com/PhdSatyam/Phddata) — BRSR tables | BRSR tables for 1,234 companies, FY2022-23 to FY2025-26; General, Management and Principles 1–9 disclosures with source report page references. | Data CC BY 4.0; code MIT. Automatically extracted; provider documents quality limitations; underlying issuer reports remain issuer property. | Added an on-demand, pinned-revision BRSR reader in Fundamentals → ESG / BRSR. It fetches the selected company file from the upstream source, validates the schema, preserves year/section/page references and does not create an ESG score or mirror the full corpus. |

## Licensed code, not a licensed transcript corpus

| Provider | Finding | Decision |
|---|---|---|
| [JS12540/concall-parser](https://github.com/JS12540/concall-parser) | MIT parser for earnings-call PDFs; relies on Groq NLP credentials and does not guarantee T1's physical-PDF-page citation/figure-verification schema. | Do not replace T1's existing evidence-grounded AI pipeline. Revisit only as a separately tested parser. |
| [tapariapurv/indian-stock-data-hub](https://github.com/tapariapurv/indian-stock-data-hub) | MIT application code, but not a bulk licensed corpus of transcripts or financial statements. | Implementation reference only; underlying issuer/exchange source terms still apply. |
| [G-Majumder/indstocks](https://github.com/G-Majumder/indstocks) | MIT Python client; README says it aggregates Moneycontrol, Screener, Investing.com and other sources. | Code is MIT, but this is not an open financial dataset. Underlying website terms and redistribution rights are separate; not integrated as a data feed. |
| [sahiljani/screener-india](https://github.com/sahiljani/screener-india) | MIT-licensed Node/TypeScript client for Screener.in; package requires Node 22 and fetches website data. | Client code licence does not grant rights to republish Screener.in data. Not integrated into public Pages pending source permission. |
| [thedocstox/Indian-Stock-Market-NSE-BSE-Data-Financials-Fundamentals-and-a-lot-more](https://github.com/thedocstox/Indian-Stock-Market-NSE-BSE-Data-Financials-Fundamentals-and-a-lot-more) | MIT applies to repository skills/manifests/docs; service requires account or API key and is governed by DocStoX Terms. | Not an open bulk dataset or a redistribution grant; not integrated into public Pages. |
| [Tapetide-hq/nse-bse-indian-stock-market-data-mcp](https://github.com/Tapetide-hq/nse-bse-indian-stock-market-data-mcp) | MIT server code; hosted service requires a personal token and is governed by Tapetide Terms of Service. | Code licence does not grant public redistribution rights for hosted market data. Not integrated into static Pages. |
| [auenkr/stock-market](https://github.com/auenkr/stock-market) | No repository licence found in this audit; deployed API/MCP service. | Source limitations and upstream data rights are not sufficiently documented for redistribution; not integrated. |
| [ABHIJITSINGH14/indian-stock-market-data](https://github.com/ABHIJITSINGH14/indian-stock-market-data) | MIT code; README describes personal/educational use and sources including Yahoo Finance, NSE and BSE. | No separate source-data redistribution licence identified; not integrated. |

## Not safe to copy or redistribute without permission

| Provider | Finding | Decision |
|---|---|---|
| [0vatsa/corporate_disclosures](https://github.com/0vatsa/corporate_disclosures) | 75 GB transcript/presentation archive linked through Google Drive; no data licence found. | Do not ingest or redistribute the corpus without permission. |
| [samyakjain0606/awesome-stock-skills](https://github.com/samyakjain0606/awesome-stock-skills) | Research skills and workflows; no repository LICENSE found in inspected default branch. | Do not copy code until a licence is supplied. |
| [prasoonvj-del/concalls](https://github.com/prasoonvj-del/concalls) | Public concall catalogue and AI summaries; no repository LICENSE found. | Used only for discovery metadata and a pinned external Markdown-note link labelled unverified; fetch and validate the original BSE/issuer PDF. T1 does not copy the external AI summary or bulk transcript data. |
| [vs916491-maker/NSE-fundamentals-desk](https://github.com/vs916491-maker/NSE-fundamentals-desk) | Public JSON mirror derived from NSE/XBRL; no repository LICENSE found. | Existing adapter dependency requires rights review before expanding redistribution. |
| [SandeepMandhan/ekdost-nse-data](https://github.com/SandeepMandhan/ekdost-nse-data) | Public NSE-derived data mirror; no repository LICENSE found. | Existing adapter dependency requires rights review. |

## Rules for every future provider

1. A public GitHub repository is not automatically open-licensed.
2. Record code licence, data licence, upstream issuer/exchange terms, symbol coverage, reporting basis, period, units, update cadence and source revision independently.
3. Do not use a third-party AI summary as source evidence. Preserve the original PDF/issuer filing, physical page, source hash and verified figures.
4. Never merge standalone and consolidated series. Missing values remain null; do not convert them to zero.
5. Validate source freshness and schema before replacing a previously verified feed.

## Existing official-feed and mirror dependencies

- `scripts/prepare_eod.py` uses NSE's official full-bhavcopy archive for the newest available session and `SandeepMandhan/ekdost-nse-data` as historical warm-up. The mirror repository did not expose a data licence; its historical use remains under rights review.
- `scripts/refresh_deals.py` fetches NSE and BSE official bulk/block-deal endpoints. Source URLs and exchange labels are retained; redistribution terms were not independently verified in this audit.
- `scripts/adjust_eod.py` uses the NSE corporate-actions endpoint. Unresolved events are not adjusted by guessing; data redistribution terms still need confirmation.
- `scripts/refresh_nse_security_master.py` fetches the official NSE CM MII security master and records a SHA-256. The public report endpoint's redistribution terms have not been independently confirmed.
- `scripts/refresh_ownership_history.py` uses the CC0 historical archive only as fallback enrichment; official NSE XBRL records always win on matching symbol/quarter.
- The current NSE FII/DII session comes from NSE via nselib; historical backfill is attributed to the CC BY 4.0 `tietiy/nse-fii-dii-daily` dataset.
