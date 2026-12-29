# Swing shortlist

Open **Radar → Swing shortlist** or use `?setup=swing#radar` on the built site. Use **Screen rules** to see the thresholds and **Review** to see why a stock near a pivot failed. Select a row for the price levels, volume, two earnings comparisons, ownership, pledge and filing links. Export CSV respects the selected tab, filters and sort order.

## Review after each close

1. Check the close date and market regime. The app uses the latest expected NSE session from 16:00 IST. It pauses on stale or mismatched inputs, a weak market or zero model exposure. The exposure cap is the existing model’s estimate. It does not account for your holdings.
2. Use **Watch** to research stocks below the pivot. **Confirmed** requires a fresh close from the prior 20-session high through 3% above it on at least 1.5 times the prior 20 sessions’ average volume. A previous close already at or above its own pivot fails the fresh-cross rule.
3. Inspect **Fundamentals** and the underlying reports. Verify results dates against exchange notices. The published event feed may miss future announcements. A blank pledge is unknown. Use **Reported zero pledge** if that distinction matters for your screen.
4. Check exposure, existing positions, liquidity, entry and invalidation separately in the Swing desk before considering a trade. The distance to the prior 20-session low is measured from the higher of close and pivot. It is a reference for comparing setups. A gap or poor fill can produce a larger loss.

### How the list is built

The technical universe uses common equities from the matching EOD scan. Close must be at least ₹50, 20-day average turnover at least ₹5 crore, average daily range above zero and at most 6%, and relative strength at least 80. Close must exceed the 50-day average, which must exceed the 200-day average. Candidates must be within 15% of their 52-week high and between 5% below and 3% above their pivot. Failed and extended setups are excluded.

Review includes missing volume or lows, unconfirmed crosses, distances above 12%, elevated or critical risk flags, known results from today through day seven in India, and missing or mixed earnings evidence. Watch-level risk flags remain visible. The calendar must be populated, free of reported feed errors and checked within 36 hours.

Quarterly growth uses the NSE XBRL series for one reporting basis. The latest quarter must show sales growth of at least 10%, EPS growth of at least 15% and positive growth in profit after tax. All three must have grown in the preceding quarter as well. Each comparison uses the same quarter a year earlier. Acceleration means both sales and EPS growth rates increased. Missing or nonpositive comparison bases do not qualify. Changes in growth and operating margin are in percentage points.

Annual EPS is separate and can have a different reporting basis. The annual growth column is calculated from extracted data by [PhdSatyam/Phddata](https://github.com/PhdSatyam/Phddata) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Verify printed EPS and changes in share count with the issuer. Quarterly EPS growth and annual EPS growth are distinct from trailing twelve-month growth. Comparing two complete trailing years requires eight quarterly observations.

For custom combinations, use **Institutional Screener → Filters & Columns** and **Save Screen**. Its wider **Breakout Now** preset uses RS ≥ 70 and the same confirmation rule. Its separate volume filter uses the published 50-day volume ratio when available.

## Test the earnings rule

Use **Forward test → Save this scan** on a fixed schedule after the close. Each saved pair uses up to five stocks per side with verified identifiers. The first basket uses the risk-screened ranking. The second adds the earnings rule, with the same number of stocks. Both rank confirmed crosses first, then higher RS and smaller absolute gaps. Display filters do not affect the experiment.

Use **Check outcome** after ten trading sessions. Both portfolios use equal weights from the first NSE open after the save date in India to the tenth close, less an assumed 0.40% round trip. This tests selection, including watch candidates, without entry triggers, stops, dividends or a simulation of real fills. Adjusted price histories must match the saved identifiers, original closes and Nifty 500 dates. A missing member or adjustment mismatch withholds both results. Check promptly while dates remain in the chart window.

Saved comparisons live in this browser and origin. Use the existing workspace backup to transfer them. Avoid judging the rule from a few overlapping periods. Record unresolved pairs and compare independent windows across market conditions before drawing a conclusion. The assumptions have no demonstrated performance advantage.

## Snapshot from 28 December 2026

The published [scan](https://breakoutcharts18-source.github.io/t1/eod/scan.json) and [EOD prices](https://breakoutcharts18-source.github.io/t1/eod/radar.json) had version `55f36bd813c2cc798f4355cc`. With the calendar checked on 29 December, 1,494 equities yielded 74 candidates near pivots, 30 passing risk checks and 18 meeting the growth rule. Eight had accelerating sales and EPS. All 18 were below the pivot. No stock confirmed under the full rule. This is a dated screening example. The source URLs update with each release.

## Installation and testing

The existing NSE health and Pages workflow builds the application on main. The checked-in index.html does not need to change.

Run `node scripts/test_upgrade.cjs` and `python3 scripts/test_build_app.py`. After building with the normal workflow and its data, run `python3 scripts/e2e_smoke.py _site`.
