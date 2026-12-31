# T1 local research controls

Use a Windows **Command Prompt** with your existing clone and its original trusted Market Lab files. Python pickle files can execute code. Use only files created locally by your trusted installation. Do not copy downloaded pickles into this cache.

## First run

Run once with the existing clone at `%USERPROFILE%\t1`. This adds an isolated sibling checkout. It leaves the existing branch, uncommitted changes, Python environment and market data where they are.

```bat
cd /d "%USERPROFILE%\t1" && git fetch origin research/phase01-local && git worktree add --detach "%USERPROFILE%\t1-phase01" FETCH_HEAD && call "%USERPROFILE%\t1-phase01\T1-CONTROL.bat" evidence
```

For subsequent runs double-click `T1-CONTROL.bat` inside **t1-phase01**. If that worktree already exists, open its launcher. Do not overwrite an existing directory. Git supplies the primary clone path. Set `T1_PARENT` to the primary clone if you keep the data elsewhere. The launcher prefers an existing Market Lab virtual environment and otherwise uses Python on PATH. Node 22 or newer, Python 3.11+, pandas, NumPy and available IST zone data are needed for the full checks. It installs nothing.

| Key | Operation |
|---|---|
| 1 | Serve cached Market Lab summaries at [127.0.0.1](http://127.0.0.1:8810/lab.html). A busy port is left alone. This read-only view omits live scans and broker settings. The embedded radar may show a waiting message |
| 2 | Fingerprint existing bar and trade files. Recognise 1d, 5m and 60m Market Lab layouts |
| 3 | Validate OHLCV, session coverage, timestamps, missing buckets, extreme moves, duplicates and dated action references |
| 4 | Count stored variants and reconstruct selected pre-cutoff entries from bars |
| 5 | Run pinned strategy, accounting, data, dry-run and regression checks |
| 6 | Run diagnostic baselines after passing parity. Writes local event and cash ledgers, then exports the compact reports |
| 7 | Resume interrupted research. A resumed R can request missing public references again. Completed checks with matching inputs are reused |
| 8 | Rebuild the ZIP from the allowed reports |
| 9 | Signal only the service that this worktree started. An existing `run.bat` service remains under your control |
| E | Run 2, 3, 4, EOD reconciliation, 5 and export. Inspect a partial ZIP if a check fails |
| L | Poll T1's two published feeds ten times at 60-second intervals during verified regular market hours. Run 8 after the pilot |
| R | Review an existing cache with up to four public reference CSVs, then run E and export |
| Q | Exit the menu. Use 9 first to stop an owned service |

No datasets are downloaded by E or 6. No service is needed for these jobs. One offline job runs at a time. Numerical thread pools are limited to one. The runner reads one pandas pickle at a time, bounded by 32 MiB per bar file or 384 MiB per trade file on disk. A trade table must fit in memory. The signal adapter has a 448 MiB Node heap and the baseline has an 800,000 daily-row ceiling. Use Ctrl+C to interrupt. Hash and JSON checkpoints stay under the research worktree. Avoid simultaneous writes by a vendor refresh.

## Review an existing checkout

In Windows Command Prompt for an existing isolated research worktree run

```bat
cd /d "%USERPROFILE%\t1-phase01" && git fetch origin research/phase01-local && git merge --ff-only FETCH_HEAD && call T1-CONTROL.bat review
```

R requests only missing files from the [published mirror used by T1](https://github.com/SandeepMandhan/ekdost-nse-data/tree/39c346946372d5d2b9f0d8b4170f22409138ac48). These are full Bhavcopies for 23, 28 and 30 December 2026 and a split/bonus catalogue, about 1.27 MB combined. The requests carry no symbols or private files. SHA-256 and the full EQ parser protect the new copies in `.t1-research/inputs/`. Existing local files take precedence. Download failures leave them intact and appear in `reconciliation.json`. E remains offline. No price is overwritten or automatically adjusted. A common ex-date is a lead only. This catalogue does not resolve mergers, delistings, identifiers or all price adjustments.

## Private outputs

The evidence file is **%USERPROFILE%\t1-phase01\.t1-research\T1-evidence.zip**. Share that ZIP privately with the next session after reviewing its contents. It contains symbol names, dates, cache hashes, summary counts and limited trade examples. Keep it out of Git. The launcher has no upload function.

| Report | Interpretation |
|---|---|
| `run.json` | Git revision, local implementation fingerprint, Python version, included reports and omissions |
| `manifest.json` | Source ID, file SHA-256, size, symbol, timeframe, index flag, package versions, caveats and trade files |
| `validation.json` | Pre-cutoff rows, full bar grids, sparse flags, closure conflicts, candidate gaps by date and ex-date matches. A missing bar may also be a suspension |
| `trades.json` | Keys, counts and bounded checks with event, symbol, date and rule/exit coverage. Null independence and fill counts mean unknown |
| `parity.json` | Per-suite status. A pass includes required divergence tests |
| `reconciliation.json` | Up to five latest local raw EQ comparisons. Review unmatched names, missing bars, differences above 50 basis points and any retrieval failures separately |
| `baseline.json` | Optional action 6. Ten-session event outcomes, independent strategy paths, VCP cash scenario, ALPHA availability, intraday coverage |
| `live.json` | Optional action L. Per-poll coverage, timestamps, suppressed late observations, missing buckets, provider failures, reference and dry queue metrics |

`runs/<fingerprint>/events.jsonl`, cash and ALPHA ledgers, `cache/`, `observations.json`, `levels.json`, logs, settings, credentials and input files stay out of the ZIP. Each report has its own date or run context. Re-run E after a data refresh. Action 8 packages existing reports without scanning the data again.

## Inputs and timing

* Market Lab reads from the primary clone's `local-companion/market-lab/data/bars/{1d,5m,60m}/SYMBOL.pkl`, `swing_trades.pkl`, `trades_5m.pkl` and `trades_60m.pkl`. The runner never calls setup, download, broker or trading services.
* Reconciliation uses authorised `public-market/bhav/sec_bhavdata_full_DDMMYYYY.csv` files or copies in the worktree's `.t1-research/inputs/bhav/`. It calls `scripts/prepare_eod.py::read_csv` with exact dates, unique EQ symbols and at least 1,000 rows. Run `T1-CONTROL.bat reconcile` then 8 after new files arrive. The closing price can differ from a last trade. Discrepancies trigger review. Files are never merged.
* The technical ALPHA study needs 285 full pre-cutoff sessions, ten forward sessions, delivery and `public-market/meta/corpactions.csv`. Its separate paper replay reads dated `.t1-research/inputs/alpha/YYYY-MM-DD.json` objects with `picks`, `radar`, matched `version`, `observedAt`, original `ctx` including `weather.asOf`, and `charts` keyed by symbol. Only authentic as-of inputs qualify. Do not create historical packs from current rankings.
* L uses up to 500 sorted local daily non-index symbols, or T1 level symbols if no manifest exists. The universe remains fixed per pilot. It times T1 snapshot availability. For an independently authorised reference, refresh `.t1-research/inputs/reference.json` atomically with `{"independent":true,"date":"YYYY-MM-DD","quotes":{"SYMBOL":[price,previousClose,changePct,high,low,volume,epochSeconds]}}` using numeric fields. Compare observations within five seconds. The source must be genuinely independent.
* Run `T1-CONTROL.bat live --polls 30` for a longer pilot. Only if you separately have permission to automate Yahoo Spark access, the optional `--authorized-yahoo` flag adds a sequential sweep of at most 25 batches of 20. It reads constituent minutes for five-minute candles. It stops on denial, rate limits, repeated failures or a cycle deadline. It does not rotate addresses or credentials. No NSE website scraper or broker API is started.
* A fresh quote requires a positive coherent price and an original current-session timestamp no older than 90 seconds. The dry queue also requires a complete, current, aligned first bull close, a fresh post-close observation and no excessive measured reference deviation. Stale cache entries are never reused for signals. A network failure leaves the last valid observations dated and intact.
* `first_observed_breakout_s` includes late first sightings and startup backlog. `detection_s` covers qualifying dry alerts only. Compare both. Exchange-reported trade age includes inactivity. Close-to-publication includes vendor and scheduler delays. Publication-to-local includes polling, transport and caches. Poll gaps and schedule slip are measured independently. Pure vendor delay and Telegram delivery stay null without the required timestamps. Dry routing uses a text-only in-memory mock with no chart rendering or network delivery.
