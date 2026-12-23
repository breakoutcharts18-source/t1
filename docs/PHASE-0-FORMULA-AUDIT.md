# Phase 0 — Formula inventory

Audit date: 23 December 2026  
Scope: requested metrics plus the existing breadth, Groups, scanner and Daily Picker engines.

## Requested formulas

| Metric | Status | Existing implementation / gap |
|---|---|---|
| MR20 | MISSING | No formula or named metric found in the inspected production engines. There is an SMA20, 20-session return, and a separate 20-session market breadth component, but none is defined as MR20. Do not substitute one for another. |
| U4 | REAL equivalent exists | Breadth engine flags a liquid NSE EQ symbol when its daily percentage change versus prior close is at least +4%; aggregates the count as `up4`. No separately named U4 card exists. |
| D4 | REAL equivalent exists | Breadth engine flags a liquid NSE EQ symbol when its daily percentage change versus prior close is at most -4%; aggregates the count as `down4`. No separately named D4 card exists. |
| W20 | MISSING | No named W20 metric or formula found. A 20-session return, SMA20 and ±25%/±50% monthly-mover metrics exist but are not interchangeable with W20. |
| RS | EXISTS, multiple variants | Groups balanced RS and Daily Picker RS are distinct, documented below. |
| VCP | EXISTS, multiple variants | Scan Engine and Daily Picker use different VCP gates; preserve them as separate named methods. |
| Base status | EXISTS as lifecycle classification | Daily Picker has strict lifecycle categories; this is not a universal base-age/stage formula. |
| Streaks | PARTIAL | Squeeze-on bar streak and trade win/loss streak statistics exist. A verified base-age / base-status streak metric was not found. |

## Existing U4 / D4 and breadth regime

For each eligible liquid EQ symbol and session:

- `up4` = daily percentage change >= +4%.
- `down4` = daily percentage change <= -4%.
- Aggregate `up4` and `down4` counts per session.
- `ratio5` = sum of `up4` over the trailing five sessions (including today) divided by sum of `down4` over the same sessions.
- `ratio10` = equivalent trailing ten-session ratio.
- If the down-mover denominator is zero, the ratio is null, not infinity.

The breadth composite is a weighted average over available components:

| Component | Weight |
|---|---:|
| Advance / decline | 25% |
| Percentage above SMA40 (T2108) | 25% |
| 52-week high / low balance | 20% |
| Five-session ±4% mover participation | 15% |
| Ten-session ±4% mover participation | 15% |

Stance bands: 80+ Strong breadth; 65+ Constructive; 50+ Mixed; 35+ Weakening; below 35 Defensive. These labels are the breadth engine's existing labels, not the requested Bullish/Neutral/Weak mapping.

## Existing Market Health composite

The Market Health engine combines:

- Breadth regime: 60%.
- Sector strength (share of sectors with average balanced RS >= 60): 20%.
- Sector rotation (Leading sectors = 1, Improving = 0.5, Weakening/Lagging = 0): 20%.

It requires at least 60% available component weight. Posture bands are 75+ Risk-on, 60+ Constructive, 45+ Cautious, otherwise Defensive. Confidence is explicitly limited because benchmark-index trend, distribution-day history and India VIX are not joined. It is a qualitative regime indicator, not a target allocation formula.

## RS variants

### Groups balanced RS

For each symbol and horizon (21, 63, 126, 189 and 252 sessions):

1. Calculate symbol return over the horizon.
2. Calculate the median return across the active universe.
3. Calculate excess return versus that median.
4. Convert excess returns to a 1–99 percentile rating (ties share average rank).
5. Composite the horizon ratings using weights 20%, 30%, 20%, 15%, 15%.
6. Require at least 45% weight coverage; rank the composite again to produce the final overall RS.

The 1-day and 1-week ratings are also displayed separately and are not part of the weighted composite.

### Daily Picker RS

- Raw score = 60% of 63-session return + 20% of 126-session return + 20% of 252-session return.
- If a longer history is unavailable, the relevant term falls back to the 63-session return.
- Percentile rank is assigned across the liquid eligible stock set on a 0–100 scale.

These RS values should not be silently combined or relabelled as one universal RS.

## VCP variants

### Scan Engine VCP proxy

- Build three consecutive 10-session high-low ranges.
- Range width = (maximum high - minimum low) / maximum high × 100.
- Latest range must be <= 8%.
- Each successive range must be <= 90% of the preceding range.
- Stock RS must be >= 70.
- Output label explicitly says `VCP (range-contraction proxy)`.

### Daily Picker VCP

Requires the existing trend gate (close above SMA50, SMA50 above SMA200), rising SMA200, price within 15% of the 252-session high, strictly contracting 10-session ranges with the latest range <= 8.5%, and five-day average volume / prior comparison average <= 0.70. It is not identical to the Scan Engine proxy.

## Base lifecycle

Daily Picker lifecycle is assigned in this priority order:

1. Failed — recent breakout failure.
2. Invalidated — trend not valid and close below SMA50 and SMA200.
3. Extended — more than 12% above pivot or more than 25% above SMA50.
4. Breakout — 52-week breakout setup.
5. Retest — retest setup.
6. Pre-breakout / Contracting — VCP or TIGHT10, with Pre-breakout when close >= 96% of pivot.
7. Contracting — inside-bar or pullback setup.
8. Emerging — early-leader or delivery-accumulation setup.
9. Forming — trend valid and within 15% of 252-session high.
10. Neutral — fallback.

Other scanner UI labels are simpler and should not be conflated with this lifecycle.

## Streaks

The Intelligence Engine squeeze uses a 20-period Bollinger Band (2 standard deviations) and Keltner Channel (20-period EMA / 1.5 ATR). Squeeze-on means the Bollinger upper/lower bands are inside the Keltner upper/lower bands. The `bars` value counts consecutive squeeze-on bars; `released` means the previous bar was on and the current bar is off.

Trade analytics also calculate win/loss streaks. Neither implementation establishes a base-formation age or base-status streak. That remains missing.

## Do not implement until specified

- MR20 definition and its denominator/universe.
- W20 definition and whether it is a weekly count, breadth ratio, or another measure.
- Any mapping from Strong / Constructive / Mixed / Weakening / Defensive to Bullish / Neutral / Weak.
- The requested three-session forward statistic's event definition, conditioning state, horizon, sample window and confidence treatment.

No new adjustment factor, metric formula, or API endpoint is inferred by this audit.
