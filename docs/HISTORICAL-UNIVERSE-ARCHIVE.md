# Historical Universe Archive — Phase 1

## Purpose

Build a reproducible point-in-time membership layer before allowing universe-sensitive scanner, breadth, RRG, performance or backtest results to make historical claims.

## Existing T1 baseline

- `scripts/build_universe_history.cjs` currently appends daily deltas from the T1 NSE-backed EOD radar. Its base is the first available radar session, and its membership is a traded-security proxy because radar metrics require valid EOD observations.
- The all-market archive is currently only two sessions deep. It is not a historical all-common-equity membership archive.
- The separately published CC0 `data/index-membership-history.json` contains 41 NSE index histories (6,994 intervals). It is useful for named index studies, but is not the all-market universe.
- The daily NSE CM MII security master is the preferred official classification source from 2024-02-05 onward. The dated file is not currently available as a long historical public archive; retain daily snapshots when received.

## Phase 1 source addition

This phase adds the pinned MIT-declared `prathmeshgupta/nifty-pit-universe` monthly Nifty 500 source as a separate dataset. It is keyed by ISIN and retains both month-end `as_of_date` and `pit_available_date`. Membership must not be exposed to a backtest before its availability date.

The importer validates:
- Full source revision and SHA-256 provenance.
- ISO dates, monthly chronology and one snapshot per month.
- 500–510 members per monthly snapshot, unique ISINs and ranks.
- Availability date is not earlier than the membership as-of date.
- The imported feed remains explicitly classified as Nifty 500 index membership, not all-NSE-equity membership.

Upstream describes its data as reconstructed from official NSE reconstitution events and Motilal Oswal mutual-fund portfolio disclosures. The repository declares MIT; the upstream methodology and source evidence still need independent audit. This feed is supplementary and must not be silently merged into the all-market archive.

## Identity and delisting controls

- ISIN is the primary identity key for the monthly Nifty 500 feed.
- Symbol aliases are a separate, dated mapping layer. Never join historical records by today's ticker alone.
- Do not accept provider-supplied terminal salvage values, delisting reasons or IPO/listing dates as verified outcomes without issuer/exchange evidence.
- Do not synthesize a missing constituent, price history, delisting date, or adjustment factor.
- Unmatched ISIN-to-symbol/price joins remain unresolved and are excluded from any performance result that requires a valid instrument mapping.

## Release gates

1. Validate the actual pinned upstream CSV in CI, not only synthetic fixtures.
2. Run the full existing Python, Node, EOD, scanner, Groups/RRG/Matrix, UI, and suite-snapshot regression tests.
3. Inspect the produced data file, byte size, coverage manifest, and availability-date rules.
4. Merge only after the latest head's full CI passes.
5. Deploy only after merge and verify the actual Pages artifact and production manifest.

## Not enabled by Phase 1

No survivorship-safe all-market backtest claim, no retroactive application of today's universe, no use of Nifty 500 membership as a proxy for all NSE stocks, and no replacement of the existing daily archive.
