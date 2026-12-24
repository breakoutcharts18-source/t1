# Historical universe archive — phases and operating contract

## Phase 1 — PIT index membership
Published separately as `pit-nifty500-history.json`: monthly Nifty 500 membership with source revision, ISIN identity, as-of date and availability date. It is an index-membership dataset, not the all-NSE universe.

## Phase 2 — Dated ISIN identity and symbol aliases
`nse_isin_universe_history.cjs` consumes the validated daily NSE CM MII security master. ISIN is the durable key; symbol, series and company name are dated attributes. The daily delta archive records additions, removals and changed aliases. Same-day rebuilds replace that date; stale source dates cannot roll the archive back. Unobserved dates and pre-archive history return unresolved rather than guessing.

## Phase 3 — Daily NSE common-equity universe
The same archive records the dated membership of the NSE MII common-equity set, excluding fund/ETF ISINs and rights entitlements. This is a daily security-master universe, not proof that a security traded or had a valid price on every session. The importer deliberately selects the NSE-listed MII report and excludes the broader BSE-exclusive report.

## Phase 4 — Consumer integration and guardrails
`scripts/historical_universe_guard.cjs` is the shared fail-closed gate. It resolves symbol → ISIN at the requested date (daily official NSE MII archive first, validated historical symbol changes second), checks the latest Nifty 500 snapshot that was actually available by that date (maximum age 62 days), requires an exact-date OHLCV bar, and requires explicit resolved corporate-action and verified-adjustment evidence. Missing, stale, conflicting or unsupported evidence is rejected; no current-ticker fallback is permitted.

`scripts/build_suite_snapshots.mjs` now runs a sampled strict PIT audit and publishes `data/historical-universe-audit.json`. Groups and Breadth snapshots carry its coverage summary, and `data/data-quality.json` reports the gate status. `validation/build_performance.cjs` stamps its existing aggregate with `pointInTimeMembership=false` and `survivorshipSafe=false`.

The audit is a separate eligibility diagnostic; it does not silently replace legacy scanner, Groups/RRG/Matrix, Breadth or performance metrics with a small/incomplete subset. Those legacy outputs remain explicitly non-survivorship-safe until their underlying price, delisting, corporate-action and historical membership coverage is sufficient for a full strict replay. A zero/low strict eligible count is a data-quality result, not a reason to relax the gate.

## Provenance and limitations
The NSE MII file is the official daily source for snapshots from the first successfully archived date onward. It does not reconstruct earlier ticker changes or earlier all-market membership. The PIT Nifty 500 feed is a third-party reconstructed monthly dataset and remains separately labelled. Do not infer delisting dates, IPO dates, corporate-action factors, or missing historical members from today's master. This archive is a growing verified history, not a fabricated backfill.
