# Line-by-line audit log

Checked: 2026-12-23  
Branch: `ui-rebuild-v2`  
Scope: new fundamentals integration and high-risk market-data / concall ingestion paths. This is not a claim that every line of the full repository and the 8 MB legacy page has been audited.

## Files reviewed and changes

### `ui/core/data_adapter.js`
- Added direct per-symbol fetch from `PhdSatyam/Phddata` (CC BY 4.0).
- Validates symbol identity, year type/range/uniqueness, basis, and array length before mapping fields.
- Chooses the basis with the latest valid year; consolidated wins a tie. Standalone and consolidated are never mixed.
- Excludes provider-flagged years, preserves nulls, and returns source URL, licence, basis, latest FY, flagged-year count and provider quality note.
- Uses a 12-second timeout, `credentials: omit`, `cache: no-cache`, per-symbol in-flight deduplication and successful-result session cache. Failed fetches are not cached permanently.
- Keeps the embedded MCapital statement data only as fallback and labels its basis/terms as unverified.
- Exposes the quarterly mirror source and unverified terms status to the view.

### `ui/views/fundamentals.js`
- Fixed `Number(null) === 0` causing missing financial statement cells to appear as zero.
- Missing values now remain blank in tables and trend-series calculations.
- Displays annual provider, licence, reporting basis, source URL, latest FY, flagged-year count and quality caveat.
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
- The GitHub concall repository is used as discovery metadata; the original BSE/issuer PDF is fetched and validated. No third-party AI summary or bulk PDF corpus is copied.
- PDF extraction is bounded by page count, CPU, memory and subprocess timeout.

### `scripts/ai_research.py`
- Reviewed secret handling, cost estimate, processed-file skipping, source SHA verification, page citations and numeric cross-checking.
- Disabled redirects for transcript PDF downloads and revalidated the final URL against the host allowlist.
- OpenAI credentials remain in GitHub Actions secrets and are not written to published JSON.

## Tests added

- `scripts/test_fundamentals_sources.cjs`: symbol/schema checks, basis selection, flagged-year exclusion, null preservation, malformed array rejection, attribution, MR20 absence and null-safe rendering in Market/Groups/Screener.
- `scripts/test_refresh_live_data.py`: raw GitHub path allowlist, redirect blocking and source-rights metadata.
- `scripts/test_ai_research.py`: transcript PDF redirect blocking.
- `.github/workflows/nse-pages.yml` now runs the new Fundamentals source test and already includes Python compilation and source-pipeline tests.

## Outstanding work — do not mark the repository audit complete

1. Wait for and inspect the latest GitHub Actions run; the new tests have been added but their result is not yet verified.
2. Confirm redistribution/data rights for the existing NSE Fundamentals Desk and EkDost mirrors and the concall discovery catalogue. Their repositories did not expose a data licence in this review; the feeds are explicitly labelled unverified.
3. Continue the same line-by-line review for FII/DII, bulk/block deals, ownership history, EOD adjustment/corporate actions, group/RRG, market health, screener, alert engines, service workers and the legacy `index.html` pipeline.
4. NSE MCP remains blocked for public caching/display pending written permission; see `docs/NSE-MCP-SOURCE-ASSESSMENT.md`.

No production merge or deployment has been performed.
