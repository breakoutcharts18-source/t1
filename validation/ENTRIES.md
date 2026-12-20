# Entry comparison and 60-session forward test

[Open Entries](https://breakoutcharts18-source.github.io/terminal/#entries) from Insights. Choose a price setup, market breadth on the signal date and a holding period. Both tabs use the same six Daily radar rules and list limits. Industry classifications, new listings and current financial statements stay outside the comparison because they lack consistent point-in-time coverage.

## Reading the two tabs

**Historical** reconstructs the most recent 126 sessions. For each horizon, all four methods share the same candidate dates. The last ten sessions plus the holding period are reserved so even the slowest retest has time to complete. Stocks without a trigger stay unfilled. This sample differs from the earlier split-period audit.

**Forward** locks up to 60 actual daily shortlists, including empty sessions. The first capture requires a validated close and a timestamp before the next regular open. Later runs cannot insert missed days, replace names after revisions or overwrite a saved session. The first 60 captures stay fixed while outstanding trades mature. After the final capture, allow up to 50 further sessions for all 40-day exits. Pending fills are excluded from averages. Compare final results only when the pending count reaches zero.

Setups are selected from the server's continuous NSE equity histories. The public report holds aggregate statistics and one-way fingerprints of dated signal records. The browser can match these fingerprints to the same symbol and 22 bars on your device for individual reviews. Different adjustments, old quotes, missing stocks and corporate actions can prevent a match. This lookup does not upload your data or use a brokerage account.

## Entry rules

| Method | Trigger | Simulated fill |
| --- | --- | --- |
| Next open | Appearance on the shortlist | Next session's open |
| Confirmed break | First fresh close through the original 20-session pivot on the signal day or within the next five sessions | Following open |
| Break + volume | That first break also has at least 1.5 times the prior 20-session mean volume | Following open |
| First retest | Within five sessions after the break, the low touches or approaches within 1.5% above the pivot. Every close must hold the pivot. | Following open |

All methods exit on the selected fifth, tenth, twentieth or fortieth close, counting the entry session. No automatic stop is assumed. Net return deducts 0.30% estimated charges plus 0.05% slippage per side. Best and worst movement use intratrade highs and lows. A test of the original candle low is counted separately from the simulated exit. The Nifty 500 comparison subtracts the price index return from the same opening date to the same closing date and omits unpaired comparisons. It excludes dividends.

## First reproducible historical check

[Runner output](https://github.com/breakoutcharts18-source/terminal/actions/runs/50248169451/job/154976766730) through 17 December 2026. All 126 Nifty 500 dates matched. VCP results for a ten-session hold follow.

| Entry | Completed | Signal days with fills | No trigger | Check | Win rate | Mean net | vs Nifty 500 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Next open | 539 | 95 | 0 | 4 | 44.5% | +0.35% | +0.75 pp |
| Confirmed break | 144 | 61 | 397 | 2 | 39.6% | −1.02% | −0.62 pp |
| Break + volume | 103 | 58 | 438 | 2 | 41.7% | −1.92% | −1.49 pp |
| First retest | 83 | 51 | 459 | 1 | 45.8% | −0.35% | +0.43 pp |

Each row starts with 543 observations. These repeated signals overlap. The averages measure individual simulated fills. They do not measure a compounded portfolio or an account. The different fill rates mean that a direct comparison also reflects which stocks triggered. A favourable historical average does not establish a forward advantage.

## Operation

- The existing Pages job checks daily at 08:15 and 19:00 IST, including weekends for special sessions. Actual start times depend on GitHub Actions. The public archive and cash reports are read in temporary runner storage.
- The server checks prior closes and restarts histories across data gaps and corporate actions. It checks exchange fingerprints where available. Cash holidays come from the exchange when a valid year is available. The terminal retains 2026 exceptions and uses a weekday estimate for uncovered years. Confirmed special sessions enter the calendar from validated reports.
- Before each run the builder checks previously deployed records and a second copy in the Actions cache. Mismatched saved identities and altered trading rules fail validation. A failed refresh keeps the last verified report with its original date. Missing exact index dates remain unpaired.
- The web report and market research run when the user's device is off. Individual charts, the journal, locally customised Swing filters and user-specific market data remain local. The site's separate approval gate for publishing price feeds is unchanged.
