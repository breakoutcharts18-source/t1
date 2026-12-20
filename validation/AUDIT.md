# Daily radar and terminal audit

18 December 2026 · Indian cash equities · [Open Daily radar](https://breakoutcharts18-source.github.io/terminal/#radar)

## What held up

**VCP deserves a forward test.** In the later period, 62 completed signals on 22 signal days returned an average of 2.45% after assumed costs. The simulated portfolio gained 5.52% with a maximum closing drawdown of 2.69%. In the earlier period the average was only 0.53%. The stricter data test replicated the later VCP result. It uses the same dates and measures sensitivity to data quality.

**Win rate alone was misleading.** The pre-breakout screen won 64% of the time, but its portfolio gained only 0.08% and had a 7.75% drawdown. Each day invests one of ten equal starting balances, so heavily populated days spread that balance across many names. The mean signal return gives every observation the same weight. These measures can diverge sharply.

**Quiet accumulation lost money in both periods.** The volume rule identifies candidates for review. No screen triggers an order.

### Later period, 19 October to 17 December 2026

| Setup | Signals | Signal days | Win rate | Mean net per signal | Profit factor | Portfolio | Max drawdown | Failed crosses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| VCP | 62 | 22 | 64.5% | +2.45% | 3.71 | +5.52% | 2.69% | 9/25 |
| First pullback | 134 | 30 | 53.0% | +1.24% | 1.50 | +2.34% | 2.50% | 8/17 |
| Early leaders | 479 | 32 | 47.6% | +0.53% | 1.21 | +1.65% | 2.53% | 84/147 |
| Volume breaks | 214 | 31 | 52.8% | +0.63% | 1.23 | +0.91% | 3.72% | 113/214 |
| Pre-breakout | 103 | 21 | 64.1% | +1.32% | 1.78 | +0.08% | 7.75% | 21/53 |
| Quiet accumulation | 41 | 26 | 34.1% | −0.74% | 0.56 | −3.25% | 5.79% | 5/8 |

### Earlier period, 18 June to 16 October 2026

| Setup | Signals | Mean net per signal | Portfolio | Max drawdown |
| --- | ---: | ---: | ---: | ---: |
| VCP | 499 | +0.53% | +2.28% | 5.01% |
| First pullback | 441 | −0.14% | −0.27% | 5.33% |
| Early leaders | 1,053 | −1.11% | −7.72% | 9.22% |
| Volume breaks | 586 | −0.74% | −4.46% | 6.73% |
| Pre-breakout | 390 | +0.60% | +2.71% | 5.34% |
| Quiet accumulation | 69 | −1.20% | −5.18% | 7.50% |

## Evidence and assumptions

- The [reproducible archive run](https://github.com/breakoutcharts18-source/terminal/actions/runs/50210329719/job/154852959730) used 912,446 observations across 2,942 symbols over 405 sessions, 5 May 2025 through 17 December 2026. There were 1,724 ranked stocks at the end. No customer trades, positions or account balances were used.
- The [pinned public NSE mirror](https://github.com/SandeepMandhan/ekdost-nse-data/tree/69314b24c2602104e435b85aa9ab609a3eb5798d) omitted the Sunday budget session. The test retrieved [1 February from NSE](https://archives.nseindia.com/products/content/sec_bhavdata_full_01022026.csv) and matched 2,277/2,277 previous closes going in and 2,281/2,281 going out. The test checks the 2026 session calendar and fails when fewer than 90% of overlapping prior closes reconcile.
- Raw price histories restart around flagged corporate actions, extreme gaps or material previous-close differences. The stricter rerun also restarted on any missing day or previous-close difference larger than the site's tolerance. It ranked 1,695 stocks at the end. Later average returns differed by at most 0.09 percentage points across the six screens.
- Each day's rankings use only information through that close. The last 126 sessions split into 84 earlier and 42 later. The final ten signal days of each period are ineligible because exits would cross the boundary. Entries use the next open and exits use the tenth close. Costs are illustrative at 0.30% round trip plus 0.05% slippage per side. No stop, spread model, tax on income, dividends or order book simulation is included.
- Ten separate balances compound independently. Each takes one day's capped shortlist, equally weighted. Incomplete windows stay in cash with no replacements. Four such slots occurred in the later period. Drawdown uses closing marks, so intraday losses may be larger. Failed crosses count the first fresh close through the previous 20-day high on the signal date or next five sessions, followed by a close below that fixed pivot within five sessions.
- Repeated names and overlapping positions reduce independent evidence. Universe coverage, delistings, imperfect instrument classification and actions can bias results. The browser recalculates using its own history, which can be adjusted or cover different names. This dated check is a simulation. It cannot establish an individual's future return.

## What was checked

| Area | Checks and remaining limits |
| --- | --- |
| Chart and navigation | [Chrome test](https://github.com/breakoutcharts18-source/terminal/actions/runs/50210033910/job/154851980611) exercised 67 distinct button interactions at 390 px and 66 at 1440 px. It checked chart periods and ranges, moving averages, pivots, marks, drawing controls, focus mode, zoom, replay, watchlist persistence, nine lists and both results views. The harness uses synthetic examples. Third-party links, real touch gestures and all browser combinations remain unverified. |
| Prices | Device sync retains the last valid history and checks previous closes. TejHQ history is followed by daily files with NSE and EkDost fallback. A Yahoo proxy quote is separate from EOD studies. Personal sync needs initial enablement and an open terminal. The scheduled Pages build checks sources separately. |
| Breakouts and breadth | A dip below the pivot on any of the next five closes invalidates a hold even after a recovery. Breadth restricts initial breaks to 0–5% over the pivot. Breakouts also includes larger crosses. |
| Studies | Added future-candle isolation, session-gap, sizing, costs, compounding and portfolio drawdown checks. The older Setups matrix is a gross pattern study. Daily radar results are net of modeled costs. Backtest uses its own entry and exit rules. |
| Company research | Automatic exchange announcements, transcript evidence, ownership, filing dates, quarterly comparisons and profile fallbacks have separate sources. The earnings list omits stale, cached-only or derived comparisons. Sector labels, earnings and listing dates only affect current lists. New listings may include relistings. |
| Dated sources | MCapital archives, some ratios and the separate FII flows module still use dated records. They are outside the six simulated screens. Automatic transcript extraction is partial and rejects reports without matching attribution or dates. |
| Journal | Synthetic imports tested duplicates, conflicts, realized results and position sizing. Estimated trading charges may differ from a broker statement. The audit did not import personal trading records. |

The next useful check is to keep these rules fixed and compare subsequent completed signals over independent market conditions. Track drawdown and portfolio return alongside the per-signal average.
