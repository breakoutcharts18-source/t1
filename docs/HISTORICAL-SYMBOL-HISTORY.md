# Historical NSE ISIN symbol-history backfill

## Pinned supplementary source
The MIT-licensed `prathmeshgupta/nse-security-master` source is pinned to commit `b0dc670a401aaa9469015a7a896a4de7b44b4b4c`. Only its `symbol_history.csv` and selected NSE listing-master fields are imported. The import deliberately ignores `delisting_date`, `delisting_reason`, and `terminal_salvage_rate`.

## Validation and exclusions
The importer requires a valid ISIN, NSE listing date, source-labelled symbol-change event, contiguous rename chain, unique effective date per ISIN, and final event symbol matching the pinned current symbol. Entire chains are excluded if an event predates the NSE listing date or if the chain is discontinuous. Events with no ISIN are retained only in aggregate unresolved counts, never joined by ticker guess.

## Current pinned-source audit
The upstream CSV has 1,093 rows: 419 rows with valid ISINs across 418 ISINs and 674 rows without ISIN. The importer excludes 18 entire ISIN chains because at least one event predates the NSE listing date; the remaining 400 ISIN chains and 401 rename events pass chain continuity and current-symbol reconciliation. The one no-op symbol row is not treated as a rename. Coverage spans known change events from 1999-09-22 through 2026-12-17, with source as-of date 2026-12-20.

## Resolver semantics
A symbol is returned only from the first known rename effective date onward, and only through the source as-of date. Dates before the first known event, after source as-of, ambiguous symbol lookups, excluded chains, and missing ISINs return unresolved. This avoids inventing a pre-history start date. The daily official NSE MII archive takes precedence for dates it covers.

## Scope
This is a verified supplement for 400 ISINs, not a complete exchange-wide alias history. It does not validate delisting outcomes, salvage values, or terminal prices. The 674 unkeyed symbol-change rows remain unresolved.
