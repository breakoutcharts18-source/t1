# T1 executable strategy guide

[Registry](registry.json) indexes the exact named functions, source hashes, 23 Swing predicates with starting lines, nine exits, eight ALPHA setups, 13 Research Centre rules, and 23 swing plus 39 intraday Market Lab reference definitions. Source hashes normalise CRLF. A changed definition blocks the JS adapter. Only regenerate with `catalog.py` on an explicitly reviewed new version and update the upstream pin. The source links below are authoritative for rounding, insufficient-history branches and tie handling.

## 3BO

[JS pauses and signals](../../scripts/three_bo.cjs) use a continuous 200-bar minimum, a rally 2–5 sessions back above 5% with floating tolerance, and two latest positive volumes each strictly below 50% of rally volume. Every post-rally close must stay from rally open through 102% of rally close. Close must exceed the prior calendar week's HLC pivot and seeded EMA 10/20/50/200. Rounded Wilder RSI14 must reach 55. Current volume divided by the mean of the last nine **including today**, rounded to one decimal, must be ≤1.5. The first qualifying rally wins.

Pro adds RS ≥80 from a 1–99 cross-sectional midrank of weighted returns (50% at 63, 30% at 126, 20% at 252), rally volume ≥1.5× its prior 20-day mean and pause high/low range ≤6%. Dry40 and Dry60 change the two-volume limit only. Native history uses at most 126 recent signal dates, 5/10/20/40/60-session horizons, next-open entry, a 0.4 percentage point deduction and non-overlap per symbol/horizon. Research action 6 measures base and Pro as screens at a fixed ten-session horizon.

[ALPHA's Python scanner](../../alpha/three_patti.py) uses the **preceding** nine volumes at full precision, a different equality tolerance, Python rounding, the latest available completed week, a continuity check over up to 520 sessions and externally supplied RS. Its rounded Pro fields can also differ. A fixture with rally volume 400, previous volume 95 and current volume 199 qualifies in JS and fails in Python. Neither screenshot labels nor a matching ticker establish parity.

## Swing Lab

[computeFeatures, STRATS and followExit](../../scripts/swing_lab_engine.js) define C/O/H/L/V as current OHLCV, A as Wilder ATR14, U as C above SMA200, SMA50 above SMA200 and EMA20 above SMA50. HH and prior lows exclude today unless specified. V50 excludes today. Each row below is an entry signal evaluated on the close.

| Key | Trigger | Initial stop |
|---|---|---|
| breakout20 | U and C > HH20 | C − 2A |
| breakout55 | U and C > HH55 | C − 2.5A |
| wk52 | C > HH252 and V > 1.5 V50 | C − 2.5A |
| pullback20 | U, L ≤ EMA20, C > EMA20 and O | lower of L and previous L − 0.5A |
| pullback50 | L ≤ 1.01 SMA50, C above SMA50, O and SMA200, SMA50 > SMA200 | L − 0.5A |
| rsi2 | RSI2 < 10, C > SMA200 | C − 2.5A |
| down3 | U and three successive lower closes | C − 2.5A |
| bb_low | C below lower BB20 and above SMA200 | C − 2.5A |
| squeeze | Previous BB width ≤1.1× rolling minimum, C above upper band and SMA200 | SMA20 − 0.5A |
| nr7 | Previous narrowest seven-bar range, C > previous H, U | previous L − 0.3A |
| inside | Prior bar strictly inside preceding bar, C above that preceding H, U | previous L − 0.3A |
| flag | C at −5 >1.12× C at −15, prior five-day box <2A, C above that high and SMA50 | prior five-day low − 0.3A |
| ema_cross | EMA20 crosses above SMA50 and C > SMA200 | C − 2.5A |
| golden | SMA50 crosses above SMA200 | C − 3A |
| macd | Positive MACD crosses above signal, U | C − 2.5A |
| supertrend | Supertrend(10,3) turns positive and C > SMA200 | Supertrend line |
| adx | ADX >25, +DI > −DI, reclaim EMA10, U | inclusive LL10 − 0.3A |
| engulf | Bullish body engulfs prior bearish body, L ≤1.01 EMA20, U | lower of current and prior L − 0.3A |
| hammer | Lower wick ≥2 bodies, upper wick ≤30% of range, L ≤1.01 SMA50 or ≤EMA20, U | L − 0.3A |
| pocket | Up close, V above positive prior ten-day maximum down volume, C > EMA10, U, L ≤1.05 SMA50 | C − 2A |
| gap_go | Opening gap >3%, V >2.5 V50, C above O and SMA50 | L − 0.3A |
| vcp | U, SMA200 nondecreasing over 20 sessions, prior ten-bar range <3.5A and ≤10% of low, C ≥92% HH252 and >HH10 but ≤105% HH10, close location ≥0.55, V >1.3 V50 | prior LL10 − 0.3A |
| rs_leader | Reclaim EMA10, U, 63-session excess over market proxy >15 points | inclusive LL10 − 0.3A |

`runSymbolStrategy` enters next open, prevents overlap within a symbol/combination, requires positive risk ≤12%, checks prior extreme jumps, and caps pivot chase at 3% where a pivot exists. `followExit` applies pending close exits at the next open, handles gap stops, resolves ambiguous intrabar collisions stop first, and marks unfinished trades. Standard exits are rr3_40, rr2_20, 3R/40 with early pivot failure or breakeven at 1.5R, trail3, ema20, time5, time10, and mr5 limited to mean reversion. The default grid omits time5. All production signals, raw simulations and the filtered portfolio are separate.

[Market Lab swing.py](../../local-companion/market-lab/lab/swing.py) uses a 3.6A VCP threshold in code, despite 1.8 in the docstring. It lacks T1's 10% range cap, CLV, 5% extension and rising-SMA200 checks. Its RS and regime use NIFTY. T1 uses an equal-weight proxy. Market Lab starts at 260 bars, permits up to 25% risk and has seven exit modes. [Intraday Market Lab](../../local-companion/market-lab/lab/engine.py) evaluates [39 separate definitions](../../local-companion/market-lab/lab/strategies.py) on long and mirrored charts, with D, I and DI trend variants. Each result stores eight exit outcomes across columns. None substitutes for T1 bull/bear.

## ALPHA v2.4

[Daily picker](../../alpha/daily_picker.py) uses up to 285 sessions. Liquidity starts at ₹30 and ₹2 crore average turnover. Trend means C > SMA50 > SMA200. The eight predicates are in `_compute_technicals`.

| Setup | Principal executable gates |
|---|---|
| VCP | Trend, rising 200, within 15% of high, three shrinking ten-day boxes, last ≤8%, volume ratio ≤0.70 |
| TIGHT10 | Trend, 63-day return >10%, box ≤6%, C ≥94% of 20-day pivot |
| 52WH_BREAKOUT | ≥252 bars, trend, within 1% of high, prior C <98.5% of high, RVOL ≥1.2, CLV ≥0.55 |
| RETEST | Trend, L ≤101.5% pivot, C ≥ pivot, previous close held pivot, 5-day return <6%, CLV ≥0.45 |
| INSIDE_BAR | Trend, inside bar, box ≤8% |
| EARLY_LEADER | ≥252 bars, within 7% of high, RS ≥85, positive 21-day return |
| DELIV_ACCUM | Trend, delivery20 ≥45%, change ≥8 points, within 10% of high |
| PULLBACK20 | Trend, 63-day return >12%, L ≤101% SMA20, C ≥SMA20, RVOL ≤1.2 |

Failed, invalidated, extended, neutral, recent jumps and session gaps above five are excluded. Evidence selects the primary setup. Technical candidates admit only VCP, TIGHT10, 52WH_BREAKOUT, RETEST and DELIV_ACCUM, with RS ≥75, ₹50, ₹5 crore, delivery, close, risk and analogue gates. Pivot risk >10% or close risk >9.5% fails. Rank descends by quality, setup tier and RS, then favours lower risk. Quality weights setup/trend/momentum/tightness/participation/liquidity at 20/20/22/10/15/13 with penalties and evidence adjustment. Weak or high-volatility instability suppresses the top five.

`_compute_fundamentals` checks filing comparability, sales growth ≥10%, PAT growth ≥15% or turnaround and P/E ≤100 if known. Extreme pledge, promoter reduction and suspicious profit spikes disqualify. `generate_daily_picks` intersects technical and fundamental pools for confluence. Current filings cannot reconstruct past publication times.

[Paper ALPHA](../../scripts/paper/books.mjs) requires a fresh aligned publication, loaded weather and a queue before next open. [classifyAlphaPick and syncAlphaPaperLedger](../../scripts/entry_monitor.js) separate close-confirmed breakouts/retests within chase limits from watches and delayed crossings. Entries recheck risk and capacity. Exit priority covers invalidation, observed stop, SMA20 after seven sessions and time after 20. Peak ≥1.5R can move the stop to 1.004× entry. The research adapter keeps original paper events separate from technical screen outcomes.

## Intraday

[reference, checks, scan](../../scripts/intraday_engine.js) take completed prior month, week and day. With previous monthly pivot P = (H+L+C)/3, R1 = 2P−L and S1 = 2P−H. Daily H4/L4 use prior C ±0.55(H−L). Weekly H4 is analogous. The open level is (prior H + prior L + 2×today's O)/2 − prior L.

* Bull requires previous C ≤R1 and five-minute C strictly above R1, daily H4 and weekly H4, and at least the open level.
* Bear requires previous C ≥S1 and five-minute C below S1, at or below L4 and open level, and below both literal C+0.55(H+L) day/week levels. The sum is intentional in source. Count signals only.
* Wave requires a three-minute cross of R1 from below or equality, R1 above prior H or C, and a close in 09:30–10:45 or 12:45–14:45 IST. Supertrends are context. Excluded from Phase 01.

## Other screens and research families

| Source and entry point | Scope |
|---|---|
| [Core calc](../../scripts/core/indicators.js), [Swing setupsAt](../../scripts/swing_engine.js), [Lab signals](../../scripts/lab.js) | Core VCP requires three shrinking ten-session ranges, last ≤8%, five-day mean volume ≤65% of preceding 50, C > SMA50 > SMA200, within 15% of high. Ready/forming use 3%/10% pivot zones. Also inside weeks, power play, three weeks tight, seed, first test, dry coil, retest, failure, strong close and RS lead |
| [Daily radar](../../scripts/daily_radar.js), [validation](../../validation/entries.cjs) | RS ≥70 for early/quiet, ≥80 for volume/pull/ready/VCP. Early requires a five-rank improvement within 10% below pivot. Quiet uses 15-bar flow and compression. Volume requires a cross at ≥1.5 RVOL. Ready needs a sub-3% gap and tightness or contraction. Compare next open, breakout, volume and retest at 5/10/20/40 sessions |
| [Screen check](../../scripts/screen.js), [Swing board classify](../../scripts/swing_board.js), [growth trial freeze](../../scripts/swing_trial.js) | Default RS 80, ₹2 crore turnover, ₹30, above SMA50, valid pivot, ≤5% extension. Plan overrides, stop and volume confirmation govern board state. Trial compares up to five supported growth picks with equal-sized original top ranks |
| [Scan evaluate](../../scripts/scan_engine.js), [A+ evaluateStock](../../scripts/aplus_screener.js) | Minervini stack, high/low, tight and near-pivot proxies. Scan VCP uses successive ≤90% widths and RS ≥70. A+ defaults to ₹50, ₹5 crore, RS 85, 15% from high, ADR ≤6%, above 50/200 with 50 above 200. Six pillars score price/volume/base/fundamentals/sector/risk at 20/15/15/20/10/20 |
| [Edge run](../../scripts/edge_bt.js) | SMA50 cross in an uptrend, 20-day high cross, same with ≥1.5 RVOL, top-quartile 63-day strength near a pivot, and 20-day MA pullback |
| [Research Centre extractStrategySignals](../../scripts/research_centre_engine.js) | 13 alternatives covering 20-day and annual highs, VCP, first pull, retest, earnings momentum, post-results proxy, RS, sector, accumulation, tight three weeks, IPO base and earnings/technical confluence. VCP here uses a 15-day box ≤14%, a 20-day cross and RVOL ≥1.3 |
| [Trade Lab](../../scripts/trade_lab.js), [false breakouts](../../scripts/false_breakout_engine.js), [Genesis](../../scripts/genesis_2x.js) | Separate breakout events, failure model, sector studies, entry/exit grid and configurable growth composite. No optimisation called by this runner |

For remaining ranking overlays, custom presets, position plans and experimental controls see the source map in [registry.json](registry.json). These are not automatically eligible portfolio strategies.
