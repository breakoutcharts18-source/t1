# Intraday pivot scans

Open **Discovery → Intraday** on desktop or **All Tools → Intraday** on a phone. The direct route is [#intraday](https://breakoutcharts18-source.github.io/t1/#intraday). Select a symbol to inspect the values and each comparison. The daily chart opens with the filtered list retained.

The eligible-stock list comes from the [Upstox NSE instrument master](https://upstox.com/developer/api-documentation/instruments/): a live stock-futures listing qualifies its underlying NSE cash equity for screening. Upstox is used for eligibility, not candle prices. The scanner does not use futures contract prices or place orders.

## Reading a scan

- **Session** keeps the first and latest qualifying close of each stock for that day. Earlier matches can subsequently reverse.
- **Latest bar** shows only signals on the newest reported candle for the selected interval. A stale or historical bar keeps that label.
- **All stocks** shows the latest available observation for each eligible stock with valid reference levels. Missing bars and incomplete coverage are visible. If the report is unreachable, T1 can show unfiltered daily reference levels, explicitly marked as unverified for futures membership.
- The three counts are for the full covered session before local search and watchlist filters. Times are IST candle end times. A gap in 1-minute data invalidates the containing bar and breaks a consecutive 3-minute crossover.
- Refresh reads the published report. GitHub scheduling, publication and market data can lag or fail. No guarantee of real-time notifications or parity with a scanner using a forming bar.

## Rules

The reference month and Monday–Sunday week are complete calendar periods before the scan session. For each, H, L and C are the period high, low and last close. The [standard pivot and Camarilla definitions](https://www.tradingview.com/support/solutions/43000521824-pivot-points-standard/) give P = (H + L + C) / 3, R1 = 2P − L, S1 = 2P − H, H4 = C + 0.55(H − L) and L4 = C − 0.55(H − L).

Both 5-minute screens sample the running daily close at the completed candle close. Both use the same opening level, 2 × ((prior high + prior low + 2 × session open) / 4) − prior low. The monthly level stays fixed for both sides of the crossover. The disabled 5-minute and daily RSI conditions are omitted.

| Screen | Checks |
| --- | --- |
| R1 breakout | Previous close ≤ monthly R1, running close > R1, daily H4 and weekly H4. The 5m close must be ≥ daily H4 and the opening level. |
| S1 breakdown | Previous close ≥ monthly S1, running close < S1, 5m close ≤ daily L4 and the opening level. The running close must also be below both prior C + 0.55(H + L) levels, daily and weekly. The sums are deliberate transcriptions, even though they typically impose little restriction. |
| R1 waves | A consecutive 3m close crosses from ≤ R1 to > R1. R1 must exceed the previous high **or** previous close. The latter test subsumes the high test on valid OHLC. Qualifying close times are 09:30–10:45 and 12:45–14:45 inclusive. Daily Camarilla R4 is for comparison. |

The 3m detail uses [Supertrend](https://www.tradingview.com/support/solutions/43000634738-supertrend/) with Wilder ATR lengths 13 and 15 and factors 2.7 and 3 respectively. Where available, the previous session warms up the indicator. Gaps restart its warm-up. Only upward bands below the close are shown as trailing references. Indicator values can differ from charts with a longer warm-up.

## Telegram charts

The same scan can send a **SCREEN ALERT** to one verified Telegram channel. T1 bundles new matches in one photo or album. Private and group alerts are disabled. Each chart marks the trigger candle, monthly pivot, close and daily Camarilla level. The caption shows IST candle time and age when sent. Charts use up to 24 completed 3m or 5m candles from the same source. Missing intervals are left blank. When several stocks trigger, up to 40 charts fit in an album. Long lists link back to the Intraday tab.

Only the first qualifying close per stock and screen each trading day is eligible. The close must still be the latest confirmed bar and less than one interval old at delivery. The session must be open. A delayed provider, partial coverage or a missed GitHub run can mean no alert even when a match appears in **Session**. T1 never sends an old signal to catch up. Alerts do not create trades.

The workflow uses a temporary file for charts and removes it after the run. The public report contains no additional candle history. If the renderer is unavailable or Telegram explicitly rejects an image, T1 tries a text alert while the signal is fresh. See [Telegram controls](paper-trades.md#intraday-screen-alerts).

## Data and checks

The normal EOD build writes an independent date-keyed reference table under `eod/intraday-levels.json`. Only histories passing T1's corporate-action exclusions enter this table. The **Intraday pivot scans** workflow reads it and publishes one derived report on the dedicated `intraday-data` branch without rebuilding Pages or modifying the existing live quote feed. For minute candles, Yahoo Finance batch and per-symbol charts are tried first; Groww and NSE Charting only fill symbols Yahoo did not provide. Per-symbol provider preference is retained across same-session refreshes, and each symbol shows its actual candle source in the scan details. The workflow requests snapshots from 09:15 IST through the close collection window on weekdays and checks the exchange calendar. It can also be run manually from Actions.

No browser credentials or broker tokens are required. Missing prior periods, a missing session open, contradictory price scales and future observations do not produce a signal. Last valid observations may be carried within the same session and EOD version, with their original close times. The app never treats a daily quote as a minute candle. Screen results do not enter swing selections, risk sizing or order execution.

Run `node --test scripts/test_intraday.cjs` for the formula and source tests. The main release checks include both bundle modes and a browser fixture for navigation, filtering, rule details, unavailable bars and mobile width. Test prices exist only in tests.
