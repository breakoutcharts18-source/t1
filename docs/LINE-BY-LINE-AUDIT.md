# Line-by-line audit log

Checked: 2026-12-23  
Original review branch: `ui-rebuild-v2`; production head: `main` at `af5f46f32c74a2612f4381d05e06dc4d8e5bf56e`  
Scope: new fundamentals integration and high-risk market-data / concall ingestion paths. This is not a claim that every line of the full repository and the 8 MB legacy page has been audited.

## Files reviewed and changes

### `ui/core/data_adapter.js`
- Added direct per-symbol fetch from `PhdSatyam/Phddata` (CC BY 4.0).
- Validates symbol identity, year type/range/uniqueness, basis, and array length before mapping fields.
- Chooses the source with the latest fiscal year; the licensed Phd dataset wins a tie against the embedded baseline. Within Phd data, the latest basis wins and consolidated wins a tie. Standalone and consolidated are never mixed.
- Excludes provider-flagged years, preserves nulls, and returns source URL, licence, basis, latest FY, flagged-year count and provider quality note.
- Uses a 12-second timeout, `credentials: omit`, `cache: no-cache`, per-symbol in-flight deduplication and successful-result session cache. Failed fetches are not cached, so transient errors can retry on the next request. Published JSON feeds have a five-minute session TTL; annual GitHub fundamentals refresh after one hour. Retrieval time, upstream Last-Modified and ETag are retained for freshness checks.
- Keeps the embedded MCapital statement data only as fallback and labels its basis/terms as unverified.
- Exposes quarterly and corporate-event mirror sources and their unverified terms status to the view; company-master provenance is also included in Data Health.

### `ui/views/fundamentals.js`
- Fixed `Number(null) === 0` causing missing financial statement cells to appear as zero.
- Missing values now remain blank in tables and trend-series calculations.
- Displays annual provider, licence, reporting basis, source URL, latest FY, provider-validated flagged-year count, retrieval time, HTTP freshness metadata and coverage caveat.
- Debt trend is labelled as derived total borrowings and is plotted only when both current and non-current borrowings exist for the same periods.
- Removed the stale “88 companies only” annual-data message.
- Shows the live quarterly mirror source and marks its data licence as unverified.

### `ui/views/market.js`, `ui/views/groups.js` and `ui/views/screener.js`
- Removed the MR20 range bar and all MR20 proxy labels. Did not substitute SMA20, percentage above 20-DMA or another unrelated metric.
- U4/D4 values remain only where the existing breadth feed supplies them. Unavailable metrics stay unavailable.
- Fixed null-to-zero display defects in Market sales/PAT growth, Groups medians and Screener relative strength. Missing values remain unavailable instead of appearing as 0.
- The v2 Groups view still has Industries, Taxonomy and RS/RRG only; full Groups/RRG/Matrix/Sector Map parity remains outstanding.

### `scripts/refresh_live_data.py`
- Audited upstream fetch paths, symbol/date/basis validation, XBRL URL validation, event deduplication, holdings normalization and null handling.
- Restricted raw GitHub downloads to the two configured repository path prefixes.
- Disabled HTTP redirects for raw upstream downloads and validate the final URL.
- Retained the maximum response-size bound.
- Added machine-readable `source_terms_status=unverified` metadata to events and fundamentals snapshots because the two mirror repositories did not expose a data licence in this audit.

### `scripts/concalls.py` (current external-provider-only pipeline)
- Pins the public GitHub provider's `data` branch to an exact 40-character commit SHA before reading its company directory and call library.
- Validates exchange code, unique symbol mapping, quarter/date window, PDF filename, and official BSE URL shape.
- Validates provider Markdown paths against traversal and filename rules, then creates a GitHub blob URL pinned to the same upstream commit.
- Publishes metadata, external summary links and official filing links only. It does not fetch PDFs, extract transcript text, generate summaries, or call an LLM.
- The upstream repository has no declared content licence; T1 links to the provider rather than copying its Markdown. The feed records `summary_mode=external_published_only` and `ai_status=not_used`.

### `scripts/ai_research.py` (legacy, not part of the production pipeline)
- The module remains in the repository for historical reference but is no longer compiled, tested, invoked, or supplied with an API key by the Pages workflow.
- No OpenAI credential or AI enrichment step is used in concall publication.

### UI views: Fundamentals, Screener and Charts
- Fundamentals quarterly charts pass missing values as `NaN` so SVG chart helpers omit them rather than drawing zero bars; tables keep unavailable values as dashes.
- Screener filter parsing treats null, blank and invalid values as unset while preserving explicit zero thresholds.
- The Charts trade-plan default preserves an explicitly saved zero risk amount and validates capital before applying its fallback.

### `sw.js`
- Bumped the shell cache to v15 and precaches `v2.html`.
- HTML, JSON and app JS/MJS/CSS are network-first with cache fallback; only icons, manifest and other static assets remain stale-while-revalidate. This prevents unversioned UI modules from staying stale after deployment.

### `scripts/alerts_briefing.js`
- Numeric alert types reject blank/non-finite thresholds both when saved and when evaluated; no-value alert types retain their documented defaults.
- Missing score/RS values sort last instead of being coerced to zero. Missing 50-DMA breadth renders as unavailable rather than 0%; event tags and high/low counts are null-safe. Alerts are suppressed for symbols excluded by unresolved corporate actions.

### `scripts/research_hub.js`
- Timeline event dates are normalized to strict valid ISO calendar dates before sorting/filtering. Failed concall-index fetches reset their retry state; live-data refreshes invalidate the cached concall index.
- Missing peer RS sorts last. Quarterly revenue/PAT charts scale only from observed finite values and omit missing bars; tables preserve missing values as unavailable. Smart Money analysis is skipped for unresolved corporate-action symbols.

### `scripts/upgrade_core.js`
- Shared numeric validity uses `Number.isFinite` directly, so null and numeric strings are not silently coerced to zero. Base alert evaluation rejects blank thresholds and suppresses excluded corporate-action symbols; screener rules treat whitespace-only thresholds as unset. Live events and fundamentals overlays retry independently after failed fetches.

### FII/DII, ownership, EOD, deals and security-master pipelines
- `scripts/refresh_fii_dii.py`: validates the Hugging Face rows API host and response size; historical backfill is attributed to the CC BY 4.0 dataset, while the latest session remains NSE/nselib.
- `scripts/refresh_ownership_history.py`: allowlists the exact raw GitHub archive URL, blocks redirects, and emits CC0-1.0 data / MIT code attribution. Official NSE XBRL rows retain precedence.
- `scripts/prepare_eod.py`: validates official NSE archive hosts, labels the EkDost historical mirror's data licence as unverified, retains OHLCV schema/date/duplicate/parity checks and now writes the canonical snapshot atomically.
- `scripts/refresh_deals.py`: validates final NSE/BSE response hosts, retains exchange and deal-type attribution, and does not classify disclosed clients as FII/DII. Redistribution terms are marked not assessed.
- `scripts/refresh_nse_security_master.py`: redirects are followed manually only to allowlisted NSE hosts; the compressed source file is hashed, source terms are marked not assessed and output is atomic.
- `scripts/sync_stock_screener_company_master.py`: validates symbol/ISIN/exchange, minimum universe size, source revision and SHA-256; the Apache-2.0 code licence is separated from unverified underlying data redistribution rights and surfaced in Data Health. Data Health source labels also distinguish unverified external and derived EOD feeds.
- `scripts/adjust_eod.py`: fixed a silent-drop defect where unrecognized corporate actions were not included in unresolved diagnostics. It now records unknown/missing-symbol events, detects conflicting duplicate factors, deduplicates identical events, rejects already-adjusted input, leaves ambiguous generic split ratios unresolved, preserves raw bars and writes atomically. `scripts/build_eod.mjs` validates adjustment counters/status, rejects unresolved records without a symbol, skips derived indicators for unresolved symbols, publishes a minimal `adjustment-status.json` with symbol/count status only (raw NSE event descriptions stay in the build workspace), and `build_suite_snapshots.mjs` excludes those symbols from RS/breadth/scan/Groups analytics. No-action windows are accepted only with complete diagnostics. Every unresolved factor remains unguessed.

## Tests added

- `scripts/test_fundamentals_sources.cjs`: symbol/schema checks, basis and source precedence, flagged-year exclusion, null preservation, malformed array rejection, attribution, MR20 absence and null-safe rendering in Market/Groups/Screener.
- `scripts/test_refresh_live_data.py`: raw GitHub path allowlist, redirect blocking and source-rights metadata.
- `scripts/test_ai_research.py`: transcript PDF redirect blocking and atomic AI index writes.
- `scripts/test_concalls.py`: atomic transcript-index writes.
- `scripts/test_sw_cache.cjs`: service-worker cache version and network-first app-code strategy.
- `scripts/test_refresh_fii_dii.py`, `scripts/test_refresh_ownership_history.py`, `scripts/test_prepare_eod.py`, `scripts/test_refresh_deals.py`, `scripts/test_nse_security_master.py`, `scripts/test_adjust_eod.py`, `scripts/test_eod_adjustment_guard.cjs`, `scripts/test_scan_engine.cjs`, `scripts/test_breadth_engine.cjs` and `scripts/test_stock_screener_company_master.py`: API/source host validation, licence metadata, and corporate-action unresolved/deduplication behavior.
- `.github/workflows/nse-pages.yml` now runs the new Fundamentals source test and already includes Python compilation and source-pipeline tests.

## Historical outstanding work from the initial branch review

1. Superseded: production workflow run #641 completed successfully on 2026-12-23; both test and deploy jobs passed and the Pages artifact was published.
2. Confirm redistribution/data rights for the existing NSE Fundamentals Desk and EkDost mirrors and the concall discovery catalogue. Their repositories did not expose a data licence in this review; the feeds are explicitly labelled unverified.
3. Continue the same line-by-line review for group/RRG, market health, screener and the legacy `index.html` pipeline; `sw.js`, Alerts and Research Hub have been reviewed. Source-by-source resolution of the remaining corporate-action events against official disclosures is still outstanding.
4. NSE MCP remains blocked for public caching/display pending written permission; see `docs/NSE-MCP-SOURCE-ASSESSMENT.md`.
5. Superseded for production head `af5f46f`: workflow #641 ran the full current test suite successfully. The additional browser-adapter exclusion regression and corporate-action counter tests are being added in follow-up PR #34.

Production deployment #641 completed successfully. This remains a scoped audit, not a claim that every line of the full repository or the 11.9 MB deployed legacy page has been reviewed.
 
## Production artifact audit — 2026-12-23 (Pages run #641)

- Verified the successful Pages artifact downloaded from workflow run #641 (commit `af5f46f32c74a2612f4381d05e06dc4d8e5bf56e`). The artifact contains 1,926 files and approximately 97.8 MB uncompressed.
- The deployed root `index.html` is approximately 11.9 MB. `v2.html` is also published, but the root page has no link to it; the root continues to serve the legacy terminal with the EOD and FII overlays. The v2 Groups view exposes Industries, Taxonomy and RS/RRG only; it does not yet render the published Matrix data.
- Production manifest `data/data-quality.json` reports `attention`: 9 healthy, 3 partial, 0 stale and 0 unavailable datasets. Partial datasets are concalls, corporate actions and point-in-time universe history.
- EOD radar is dated 2026-12-23 with 1,855 symbols and an official NSE archive latest-session refresh. Corporate-action adjustment remains partial: 1,691 applied events, 659 unresolved events and 66 symbols excluded by the build. No unresolved factor is guessed.
- Groups/RRG/Matrix snapshot is dated 2026-12-23 and includes 1,543 mapped Matrix symbols. The point-in-time membership archive contains only 2 sessions (2.3% coverage); historical replay before that archive is not survivorship-bias-safe.
- Market Health is 32 / Defensive with limited confidence. The published model is breadth and sector rotation only; benchmark-index trend, distribution-day history and India VIX are not joined.
- Historical production artifact #641 (before PR #35) evaluated 1,855 symbols with 0 quarterly-fundamental and 0 listing-date rows. PR #35 adds dated XBRL and official NSE EQUITY_L.csv listing-date joins; the next Pages artifact will report refreshed coverage. Annual EPS growth and institutional sponsorship remain unavailable.
- Fundamentals snapshot contains 2,417 quarterly-result symbols and 3,005 ownership symbols through 2026-09-30; latest filed date is 2026-12-18. Corporate events contain 4,500 rows through 2026-12-23.
- Historical artifact observation before the 2026-12-24 source-model correction: the old index labelled 1,256 transcript items as AI-pending. This was a misleading status for the requested product. PR #35 replaces it with published third-party summary-link coverage and explicitly sets `ai_status=not_used`; T1 does not generate summaries.
- FII/DII activity is available through 2026-12-23 (325 sessions). Deal snapshot contains 32,878 rows, but source redistribution terms remain not assessed and the NSE direct endpoint reported a ValueError while the nselib adapter supplied the verified feed.
- NSE MCP diagnostic connected and discovered 25 tools, but `market_data_published=false`. This is connectivity/schema verification only, not a live market-data integration.
- The manifest's corporate-action `received` field was null because the radar omitted received/unique event counters. Follow-up PR #34 adds those counters and preserves per-symbol exclusions in the browser adapter.
- The live website could not be loaded by the available web viewer; checks above are against the exact successful Pages artifact, not a real-browser interaction session.

## Current remaining production work (after Pages run #749)

1. The CC0 41-index PIT membership feed is being integrated separately. The T1 all-common-equity archive still has only 2 sessions; continue daily accumulation before making all-market survivorship-safe claims.
2. Expand coverage for the pinned annual-report EPS feed, eight-quarter TTM EPS and two-quarter FII+DII ownership-change proxies. The annual-report extraction is not audited and institutional ownership change is not an institutional-holder count; missing observations remain null.
3. Keep NSE MCP market-data publication disabled until redistribution/caching terms are explicitly cleared; connectivity alone is not permission.
4. Resolve data redistribution terms for unlicensed mirror sources and exchange deal feeds; keep provenance visible. NSE EQUITY_L.csv listing dates are published with `termsStatus=not_assessed`.
5. Continue source-by-source corporate-action review against official disclosures. The 659 unresolved events remain unresolved until evidence supports a factor.

## Follow-up production integration — 2026-12-24

- Workflow #643 failed in the deploy job, not in tests. The exact failing step was `Prepare and build NSE-backed server EOD snapshot`; the EOD feed was 2026-12-22 while the previously published universe archive already contained a later session. `build_universe_history.cjs` correctly refused to append an older date, but the workflow treated that expected feed lag as fatal.
- The CLI now preserves the existing newer universe archive when the incoming radar session is older. The pure `updateHistory` function continues to reject older sessions; the new `chooseHistory` path is explicitly tested for both stale-feed preservation and normal forward appends. No archive rollback or fabricated membership is permitted.
- v2 Groups now renders the published `matrix.stocks` payload. It supports symbol/company/sector/group search, sector and group filters, cap-tier filters, 1D/1W/1M/3M/6M returns, RS heat cells, progressive loading and chart navigation. The displayed mapping coverage and as-of date come from the snapshot.
- The production Pages build injects an idempotent “Open v2 Terminal” link into the legacy root header after the root page has been assembled. This avoids rewriting the 8 MB source HTML merely to add a navigation link. The injector has a test for successful insertion, idempotence and missing-anchor failure.
- The India Scan builder now joins `_site/data/live-fundamentals.json` quarterly XBRL rows and metadata by symbol. It calculates same-quarter YoY revenue, PAT and EPS only when the exact prior-year quarter is present and the comparison denominator is positive. CANSLIM exposes partial quarterly checks separately from the technical score; annual EPS growth and institutional sponsorship remain explicitly missing.
- The production data-quality manifest now reports scanner quarterly-fundamental coverage, YoY-comparable coverage and listing-date coverage, and marks incomplete scanner coverage as partial rather than healthy.
- The v2 Screener now consumes the EOD scan snapshot for RS/setup signals and prefers the dated live XBRL quarterly feed over the embedded MCapital quarterly fallback. It displays scan and XBRL coverage metadata.
- Official NSE EQUITY_L.csv is now fetched and validated into `data/listing-dates.json`; the scan joins its NSE listing date, series and ISIN by symbol, reports coverage, and offers a recent-NSE-listing age filter. The UI labels this NSE listing age, not original IPO age; `ipo.eligible` remains false and no IPO date is inferred.
- PR #35 CI run #719 passed all 41 test steps. Later commits adding NSE listing-age integration and the corresponding Screener filter are under fresh CI; production completion still requires a successful main-branch Pages deploy and artifact verification.
 
## Third-party concall summary procurement — 2026-12-24

- Corrected the product requirement: T1 does not generate concall summaries with AI and does not require an OpenAI API key for concall ingestion.
- Verified `prasoonvj-del/concalls` publishes company/quarter Markdown summaries in its public GitHub repository. Its repository metadata reports no licence; T1 therefore links to each summary at the exact pinned upstream commit and does not copy the Markdown into the T1 Pages artifact.
- `pritam-patil/concall-intelligence` provides a curated NSE transcript source list and ingestion implementation, but its repository has no declared licence and does not expose a clearly licensed ready-to-republish summary corpus. It is not treated as a content redistribution source.
- `harshul1404/marketdocs-india` is MIT-licensed software for a source/provenance metadata index, not a published summary corpus; its own README says it does not store or republish source documents and warns that exchange collection is disabled. It is not represented as a summary provider.
- `stocksense-in/stocksense-web` reports 334 generated summaries in a dated QA report, but explicitly says summary export is switched off and none are in `backend/data/concalls.json`; its repository also has no declared licence. It is not a currently consumable published-summary feed. `Hrudai-Nirmal/MajorProject-new` contains an individual transcript fixture, not a maintained published-summary corpus, and has no declared licence.
- Concall pipeline now indexes external provider summary URLs and official filing references only. It does not download PDFs, extract transcripts, call an LLM, or generate summary text.
- The GitHub Actions workflow no longer calls `scripts/ai_research.py` and explicitly publishes `ai_status=not_used` / `summary_mode=external_published_only`.
- The v2 Fundamentals → Docs & Concalls section and Charts research panel expose clearly labelled external provider-summary links to pinned upstream GitHub Markdown files and keep official BSE filing links beside them for cross-checking. Where no provider summary is published, the official filing link remains available.
- Coverage reports published-summary links and unlinked call items separately; absence of an external summary is not described as AI work pending.

## Published GitHub concall summaries — external-only sourcing

- Upstream provider: [prasoonvj-del/concalls](https://github.com/prasoonvj-del/concalls/tree/data), pinned per publication to the exact `data` branch commit SHA.
- At the checked upstream revision `1581a03b2f156e60fa761aefb426978bc920443e`, the library contained 2,907 calls and 2,037 published Markdown summaries across 1,348 BSE company codes.
- T1 publishes only validated metadata, company/period mapping, official transcript PDF URL, summary path, upstream model label and provider-supplied quality flags. The summary itself opens on GitHub at the pinned revision; T1 does not download, rewrite, or host the Markdown.
- T1's concall publication workflow no longer runs local PDF interpretation or any AI provider. The source pipeline imports no model client and requires no OpenAI/Gemini API key.
- Provider model labels and `unverified` / `metrics_unchecked` flags are passed through as upstream claims, not independently validated by T1. The UI shows these warnings beside the external summary link.
- The upstream repository has no declared content licence. Redistribution permission is therefore unverified; linking is used instead of copying. Other candidate GitHub projects found during discovery publish parsers, source PDFs or authenticated MCP APIs, not another verified, freely accessible corpus of pre-generated summaries. They are not copied into the site.
- The index retains the prior known-good publication if upstream coverage drops materially, preventing a transient or malformed provider index from erasing coverage.
- The listing-date importer validates the official NSE archive host and redirects, requires the `SYMBOL`, `SERIES`, `DATE OF LISTING` and `ISIN NUMBER` columns, rejects invalid/future dates, prefers EQ over BE, and refuses implausibly small files. A missing or blocked NSE feed leaves listing coverage unavailable rather than inferred.


## India Scan publication size follow-up — 2026-12-24

- Production deployment #733 successfully built the NSE-backed radar (2026-12-23, 1,853 EOD symbols), 2-session point-in-time universe archive, Groups snapshot, Breadth and Market Health.
- The same run stopped at the explicit 4 MB `scan.json` size assertion after adding quarterly XBRL and official NSE listing-date coverage. No oversized or truncated scan file was published.
- The compact serialization projection is merged to main and deployed in Pages run #749. It retains technical signals, quarterly XBRL YoY values, NSE listing date/age and price/volume date integrity while removing redundant per-row explanatory strings and duplicate source URLs.
- The synthetic 1,853-symbol regression test enforces the 4 MB limit and checks that XBRL/listing coverage survives compaction. The exact production artifact is 2,247,799 bytes for `eod/scan.json`; the size gate passed.

## Production artifact verification — Pages run #749 (2026-12-24)

- GitHub Actions run #749 completed successfully: all 40 test steps passed, the deploy job completed successfully, and the final Pages artifact was published from commit `9cec26353f342d1906645097532b442fddd54f03`.
- The exact artifact was downloaded and inspected. `index.html` contains the visible “Open v2 Terminal” link after all generated-page mutations; `v2.html` and the updated Groups Matrix view are included.
- `eod/groups.json` is dated 2026-12-23 and contains 1,541 Matrix stocks, all 1,541 mapped.
- `eod/scan.json` is 2,247,799 bytes (below the 4 MB gate), evaluates 1,853 symbols, and reports quarterly XBRL coverage 1,598, YoY-comparable coverage 1,514, and verified NSE listing-date coverage 1,609.
- `data/listing-dates.json` contains 2,630 NSE securities, as of 2026-12-24. The feed is from NSE India `EQUITY_L.csv`; `DATE OF LISTING` is NSE listing date, not necessarily original IPO date or first listing on another exchange. Redistribution terms remain `not_assessed`.
- Data Health reports overall `attention`, with scanner, NSE listing dates and corporate actions partial. Corporate-action status remains 1,691 applied events, 659 unresolved events and 66 excluded symbols. No unresolved adjustment factor is guessed.
- The scanner excludes quarterly filings whose filed date is after its as-of date, preventing future-filing look-ahead. Annual EPS growth and institutional sponsorship remain unavailable; no full CANSLIM claim is made.
- Concall summaries are external published links only. T1 does not generate AI summaries or copy third-party Markdown; provider/model claims and redistribution rights remain visibly unverified.
- The live website itself could not be opened by the available web viewer. These checks are against the exact successful Pages artifact and successful deployment workflow, not a live browser interaction session.

## Six-phase execution update — 2026-12-24

### Phase 1 — point-in-time index membership and all-market universe
- Added a pinned import of `aditya-jha/nse-historical-membership` at commit `8f763c6efabb8e505d0b7464e516f15d4fe3b684`. Its `index_history/data/index_membership_history.csv` is explicitly dedicated to CC0-1.0 in `LICENSE-DATA`; the build validates schema, symbols, interval dates, source URL hosts and duplicate/overlap diagnostics.
- CI validated the pinned upstream file: 6,994 membership intervals across 41 indices, with zero overlapping-interval warnings. Production publishes a separate `data/index-membership-history.json` and retains per-interval source URLs, CC0 attribution, pinned revision, SHA-256 and index-level coverage metadata. It is not substituted for the all-common-equity universe.
- The upstream documents 20/21 independent Nifty 500 list matches and a 42-month longest gap (2015-03 to 2018-10). The dataset is reconstructed from releases and snapshot floors, not daily official constituent snapshots; all historical Nifty 500 studies must show this limitation.
- The separate T1 all-common-equity archive still has only two sessions and continues to accumulate daily. Do not claim all-market survivorship-safe backtests until that archive or another properly licensed, complete point-in-time source supports the entire tested universe.

### Phase 2 — corporate-action review
- Existing safeguards continue to leave ambiguous/complex events unresolved and exclude affected symbols from adjusted-history analytics.
- Added `scripts/build_corporate_action_review.py` to convert the exact NSE adjustment run's unresolved events into a deterministic evidence queue, grouped by reason/kind and carrying symbol, ex-date, source subject and required issuer/exchange evidence.
- The queue is uploaded as a 30-day GitHub Actions artifact named `corporate-action-review`; it is not copied into the public Pages site. It contains no raw OHLCV bars. Regression tests cover complex events, duplicate events, empty queues and the no-guessed-factor policy.
- This makes the 659-event review actionable but does not claim the events are resolved. Each resolution still needs an official issuer/exchange disclosure, effective date, ratio/terms, symbol/ISIN match and independent arithmetic validation. No factors are guessed and no unresolved event is cleared by this change.

### Phase 3 — scanner fundamentals enhancement (this branch)
- India Scan imports annual EPS from `PhdSatyam/Phddata`, pinned to commit `51a6909436220536e7aedf91bcf1d3624b80776c`. The source README declares CC BY 4.0 data. Only the latest consecutive fiscal-year EPS pair is published, consolidated first then standalone; source-flagged years are excluded, and every symbol retains a source-file link and basis.
- CI validated 1,270 upstream company files: 1,184 symbols have a latest consecutive, unflagged annual EPS pair (1,015 consolidated and 169 standalone); parse errors: zero. Annual EPS growth is gated to the latest financial year available by the scan as-of date and requires a positive prior-year EPS denominator. The source is extracted from annual reports, not an audited feed; the provider warns that about 7% of company-year records are flagged and that passing plausibility checks do not guarantee correctness.
- India Scan separately derives four-quarter TTM EPS growth only when all eight exact quarter-end EPS observations are present and the source filing date is no later than the scan as-of date.
- India Scan joins canonical ownership rows and reports FII+DII ownership percentage and quarter-over-quarter percentage-point change only when both consecutive quarter rows have valid filing dates no later than the scan date. This is an ownership-change proxy, not a count of institutional holders or proof of new institutional investors.
- Missing/incomplete annual pairs, quarterly observations, ownership data and future filings remain null. The scan does not infer missing values or claim complete CANSLIM coverage.
- Added regression cases for annual EPS, flagged-year exclusion, fiscal as-of control, eight-quarter TTM EPS, ownership change, future filing exclusion, compact serialization and coverage counts. Full CI is required before merge/deployment.
### Phase 4 — licensing and provenance
- Keep source code licences separate from underlying data rights. Existing CC BY/CC0 feeds retain attribution; NSE-derived listing, corporate-action, deal and mirror feeds remain NOT ASSESSED where redistribution rights are not established.
- Public GitHub visibility is not a redistribution licence. No new unlicensed mirror data is copied or republished in this phase.

### Phase 5 — NSE MCP / delayed live data
- Not enabled. The official NSE MCP terms do not grant T1 a public redistribution, persistent caching or third-party display right. A server-side integration remains blocked until written permission covers automated access, refresh cadence, storage, derived analytics and public display. No browser-side MCP polling or public cache is added.

### Phase 6 — regression and production release
- The current production baseline is Pages workflow #750, successful on commit 64a0428447561ee687ad0aa1ea89e530687c8e77. The six-phase work on this branch is not production until its fresh CI passes, it is merged, and a subsequent Pages artifact is inspected.
