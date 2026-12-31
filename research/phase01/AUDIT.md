# Phase 01 forensic audit and architecture

Verified 1 January 2027 IST against [main at 8bbe288](https://github.com/breakoutcharts18-source/t1/commit/8bbe2884c432012655bce0c6d18ca6c1162f0f71). These observations describe that revision and public files retrieved during this audit. No private account, journal or PC was read.

## Deployment evidence

Recent main history runs from paper ledger and bot (#91), pairing repairs (#92), group support (#93), intraday charts (#94), channel-only delivery (#95) to daily Swing and ALPHA charts (#96). The channel change supersedes earlier group guidance.

The [Pages run](https://github.com/breakoutcharts18-source/t1/actions/runs/52991322776) succeeded. An EOD build with `scripts/build_app.mjs` produced the same HTML bytes as [production](https://breakoutcharts18-source.github.io/t1/). Build ID was `02f310bc91`, core asset `app-core.55adae50b5.js`, HTML SHA-256 `67dfb08d2eb4f437d0e13ec3560a7b909576ecb7fb2dc1938c52840077b9d814`. The HTML disables the legacy Yahoo browser fetch. Separate published overlays still exist.

| Captured surface | Observation |
|---|---|
| [Radar](https://breakoutcharts18-source.github.io/t1/eod/radar.json), [3BO](https://breakoutcharts18-source.github.io/t1/eod/3bo.json), [Swing](https://breakoutcharts18-source.github.io/t1/eod/swinglab.json), [intraday levels](https://breakoutcharts18-source.github.io/t1/eod/intraday-levels.json) | 31 Dec 2026 and common version `2a2e3411a9f7dcace23a7996`. 1,702 level rows available for 1 Jan |
| 3BO and [ALPHA](https://breakoutcharts18-source.github.io/t1/data/daily_picks.json) | JS reported 1,424 eligible and 6 base / 1 Pro. Python v2.4 reported 10 base / 2 Pro and 5 Technical picks. Five base names overlapped. Different histories and populations also matter |
| Swing Lab | 260 symbols, 23 strategies, 164 leaderboard combinations, 37,535 simulation rows, default VCP with rr3_40, 8 open simulated positions |
| [Quote branch](https://github.com/breakoutcharts18-source/t1/commit/74912f181d519e0db5f7f1969dd06b47ad9980a4) | 1,856 equity rows, newest timestamp 28 Dec 2026 10:52:12 IST. Both [16:07 IST](https://github.com/breakoutcharts18-source/t1/actions/runs/52949438530) and [23:46 IST](https://github.com/breakoutcharts18-source/t1/actions/runs/53015450646) workflow runs on 31 Dec passed the job with fetch and publish skipped. The observed job starts were after the 15:45 cutoff |
| [Intraday branch](https://github.com/breakoutcharts18-source/t1/commit/22b4034726b9d2960626b34b384b19515d0ed7f9) | 31 Dec. 175 of 224 symbols had rows, 165 had 75 complete five-minute buckets. All 175 rows named Groww delayed. The 21:13 IST fetch stamp cannot establish market-hour freshness |

## Data paths

| Path | Executable chain and boundary |
|---|---|
| Closing data | `.github/workflows/eod-auto-sync.yml` checks mirrors. `nse-pages.yml` stages cash data through `scripts/prepare_eod.py::read_csv`, optional `bhavcopy_fallback.py`, `adjust_eod.py`, `build_eod.mjs`, `build_suite_snapshots.mjs`, then `suite_snapshot_audit.cjs` and `production_data_audit.py`. The public EOD and browser caches are distinct from private Market Lab files |
| ALPHA | `alpha/daily_picker.py::load_public_market` resets segments for actions, price jumps and previous-close breaks, and requires 500 EQ names. `generate_daily_picks` builds a separate file from raw inputs, filings and analogues. Its five-calendar-day freshness test alone cannot certify a tradable session. The paper consumer requires additional date and stamp checks |
| Overlay | `live-quotes.yml` requests a 15-minute cadence. `scripts/fetch_live_yahoo.py::market_window_status` gates execution, preserves quote timestamps and writes a separate orphan branch. `scripts/live_overlay.js` consumes published observations. A local minute refresh cannot make this upstream job run every minute |
| Intraday | `intraday.yml` requests five-minute scans. `scripts/intraday_feed.cjs::universe` selects NSE cash underlyings of eligible Upstox futures contracts. Spark batches, Groww delayed, NSE Charting and Yahoo Chart feed `scripts/intraday_engine.js::scan`. Published derived rows omit raw chart frames. The local 500-name test measures coverage against its own denominator |
| Market Lab | `local-companion/market-lab/lab/setup.py::main` normally fetches 1d and 5m, adds 60m and intraday grids with `--intraday`. `bars.py::download/save` reads Yahoo quote OHLCV, drops missing price rows, fills missing volume with zero, keeps the last duplicate, merges with prior data. No corporate-action factors or per-row source stamps are saved. `scripts/market_lab_data.js` provides static reference tables. No automatic import of local trade files into the Pages runner was established |
| Paper and Telegram | `scripts/paper/source.mjs::sources` reads public versions. `books.mjs::swingBook` uses the filtered portfolio, and `alphaBook` uses saved pending orders and next-session bars. `store.mjs` and `ui/paper/lock.mjs` handle private history. `channel.mjs::checkChannel` verifies pairing, permissions and one channel. `screens.mjs::matches/notifyScreens` has a distinct intraday path using same-scan frames, a freshness window and first-hit deduplication. A [successful paper job](https://github.com/breakoutcharts18-source/t1/actions/runs/52991322858) gives no delivery receipt |
| Historical research | `validation/entries.cjs::capture/triggers/measure` records original selections, trigger alternatives and benchmark outcomes. `alpha/portfolio_sim.py::simulate_portfolio`, `alpha/research_lab.py`, `alpha/experiments/run_experiments.py` and `scripts/trade_lab.js` already cover simulation, winner studies, false breakouts and experiment gates. Raw historical archives are external |

## P0 findings and treatment

| Defect or risk | Local correction and open item |
|---|---|
| Market Lab `swing.py::run_symbol` rejects trades using the entry day's closing change and any later move above 35% in absolute value through exit. This conditions the sample on future prices. `follow` marks unfinished horizons at the last close and can exit on the signal close for SMA/EMA exits | Keep the original book for forensic comparison. Split uncertain data into continuous runs. Retain pre-break positions as censored. Native Swing rr3_40 marks remain open. No legacy profit figure accepted |
| Market Lab `engine.py::follow` fixed-R paths pay exactly −1R on a stop even when the next bar opens through it. The trail path handles gaps differently | Independently replay 2R with implied stored risk and report both legacy and gap-aware values. Test gap yielded −1R versus −2R. Intraday stop generation still needs full signal reconstruction |
| Market Lab and T1 use distinct VCP thresholds and regime definitions. JS and Python 3BO use different volume windows, precision and populations | Pin and execute originals. Divergence is an expected test result. [Rule guide](RULES.md) documents boundaries. No consolidation of legacy scores |
| Swing snapshot selection ranks final 20-day turnover first and replays those names backwards. `runFullLab` can fall back to a leaderboard winner when the preferred combination has zero rows | Re-rank the local top 260 on each signal date and always name the fixed exit. The cache itself still has survivor bias. Results cannot replicate historical membership without an archive |
| `entry_monitor.js::syncAlphaPaperLedger` monitors the available quote or close. EOD-only input can miss an intraday stop, and close-derived exits use the observed price | Retain the exact paper ledger as diagnostic counts. Do not promote this to validated executable profit. Require next-session and gap-aware execution comparison |
| Scheduler, timestamp and coverage gaps | Preserve valid observations and reject regressing, incomplete, stale or unaligned inputs for dry alerts. Capture late first sightings separately. No production workflow was modified |

## Free-source decision

[Yahoo's exchange guide](https://help.yahoo.com/kb/finance/article-exchanges-data-delays-sln2310.html) labels NSE .NS real time for informational display. This does not establish an API entitlement or measurable end-to-end latency. [Yahoo India terms](https://legal.yahoo.com/in/en/yahoo/terms/otos/index.html) apply. Direct bulk access is disabled unless independently authorised. [NSE website terms](https://www.nseindia.com/static/nse-terms-of-use) restrict automated collection. Use authorised local full Bhavcopy for EOD checks. Groww delayed is visible through T1's existing publication. Its independent coverage and latency remain unproven. Defer broker WebSocket evaluation pending the public-feed pilot. No subscription or public alert was enabled.
