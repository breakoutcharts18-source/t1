# Phase 2 — Market tab implementation and blockers

Implementation branch: `rebuild/phase-0-audit`

## Implemented

- Added a Market Pulse panel at the top of the existing Market/Today workspace; existing market research sections remain below it.
- Reuses the existing `data/daily_picks.json`, `eod/breadth.json` and `eod/market-health.json` build outputs.
- Added `scripts/market_pulse.js`, a pure same-session adapter. It refuses to join breadth or Market Health data when the session dates differ.
- U4 / D4 use the existing breadth engine's `up4` / `down4` counts and show change against the prior available trading session.
- The status card shows the existing Market Health posture (or Daily Picker regime if the same-session Market Health snapshot is unavailable), date, reason and source. It does not relabel existing regimes as Bullish / Neutral / Weak.
- The Do / Don't panel uses existing Daily Picker guidance and the current technical-pick state. It explicitly warns against treating Market Health posture as an allocation target.
- Source provider, generated snapshot path and as-of session are displayed.
- Missing metrics and unavailable close time are rendered as `Not available`; no market number is hardcoded.

## Explicit blockers

| Requested item | Status | Why it is not fabricated |
|---|---|---|
| M1 Bullish / Neutral / Weak mapping | BLOCKED | Current engines emit Risk-on / Constructive / Cautious / Defensive and Strong / Constructive / Mixed / Weakening / Defensive. No approved mapping to the three requested labels exists. Exchange close time is also not recorded in the source snapshots. |
| M2 MR20 range marker | BLOCKED | No MR20 formula or eligible universe exists in the repository. The five requested display bands are shown, but no marker is plotted. |
| M3 MR20 and W20 cards | BLOCKED (partial) | U4 and D4 counts and previous-session deltas are implemented from the existing breadth snapshot. MR20 and W20 remain unavailable because their formulas are missing. |
| M5 three-session forward view | BLOCKED | No market-state-conditioned +1/+2/+3 session study or all-three sample exists. Stock-level analogues are not substituted. |
| M4 Do / Don't playbook | DONE | Existing model guidance and current qualified-pick state drive the playbook; limitations are shown explicitly. |
| M6 data-derived values | DONE | Displayed counts, dates, posture and source metadata are read from same-session JSON data. Missing values remain unavailable. |

## Validation

- `scripts/test_market_pulse.cjs` checks same-session joins, previous-session deltas, source provenance, date mismatch rejection and null behaviour for missing metrics.
- The browser smoke test opened the Market workspace using the real checked-in Daily Picker snapshot and confirmed missing breadth fields remain `Not available`.
- Existing EOD, breadth and Market Health tests remain in the repository CI sequence.
- No new API endpoint, formula, price feed or data source was invented.

## Required definitions before the remaining Market metrics can be completed

1. Exact MR20 calculation, eligible universe and treatment of missing symbols.
2. Exact W20 calculation and whether it is a count, ratio or other measure.
3. Desired mapping from existing regime/posture labels to Bullish / Neutral / Weak.
4. Forward-study event definition, conditioning regime, lookback window and minimum sample-size policy.
