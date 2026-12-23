# Line-by-line audit log

Checked: 2026-12-23  
Branch: `ui-rebuild-v2`  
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

### `scripts/concalls.py` and `scripts/call_reader.py`
- Reviewed GitHub catalogue revision pinning, filename/path validation, BSE/issuer source selection, robots.txt checks, redirect blocking, issuer/period matching, PDF page extraction and SHA-256 recording.
- The GitHub concall repository is used as discovery metadata and its Markdown note is linked at a pinned commit with an “external/unverified” label. The original BSE/issuer PDF is fetched and validated; no third-party AI summary or bulk PDF corpus is copied. Both the transcript index and AI enrichment index now write atomically.
- PDF extraction is bounded by page count, CPU, memory and subprocess timeout.

### `scripts/ai_research.py`
- Reviewed secret handling, cost estimate, processed-file skipping, source SHA verification, page citations and numeric cross-checking.
- Disabled redirects for transcript PDF downloads and revalidated the final URL against the host allowlist.
- OpenAI credentials remain in GitHub Actions secrets and are not written to published JSON. AI index writes are atomic, including the no-key status path.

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

## Outstanding work — do not mark the repository audit complete

1. Wait for and inspect the latest GitHub Actions run; the new tests have been added but their result is not yet verified.
2. Confirm redistribution/data rights for the existing NSE Fundamentals Desk and EkDost mirrors and the concall discovery catalogue. Their repositories did not expose a data licence in this review; the feeds are explicitly labelled unverified.
3. Continue the same line-by-line review for group/RRG, market health, screener and the legacy `index.html` pipeline; `sw.js`, Alerts and Research Hub have been reviewed. Source-by-source resolution of the remaining corporate-action events against official disclosures is still outstanding.
4. NSE MCP remains blocked for public caching/display pending written permission; see `docs/NSE-MCP-SOURCE-ASSESSMENT.md`.
5. CI #536 passed Python compilation but failed two `test_adjust_eod.py` assertions because the fixtures placed event ex-dates after the latest EOD session; the engine correctly treated those as future events. The fixtures were corrected. CI #571 then passed Python compilation, ingestion tests, EOD/ownership/deal/security-master tests, concall/AI tests and UI syntax checks, but failed `test_fundamentals_sources.cjs` because three assertions referenced `adapter`/`ui` before declaration. Those assertions were moved below initialization on the latest head. The new EOD adjustment guard, per-symbol exclusions and null-volume tests were added after #571; no run has verified the current latest head. Remaining steps in #571 were skipped after the static test failure.

No production merge or deployment has been performed.
