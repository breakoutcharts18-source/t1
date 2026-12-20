# Project ALPHA | T1 audit and research plan

Baseline: T1 ed01fde8a8383608a64b2401701578dc0dfa8e1a. Audited 20 December 2026. This research is separate from the existing daily screener. Nothing routes orders or writes to the chart, watchlist or browser database.

## Phase 0 findings

All four repository files were matched to their Git objects. The 8,138,625-byte index contains the workspace, browser data pipeline and company snapshots. The other files implement, document and test daily price structure. No strategy runner, portfolio ledger, dated universe archive or scheduled research pipeline existed in this revision.

| Area | Preserve | Research constraint |
|---|---|---|
| Charts and workspace | Daily and weekly canvas, zoom, pan, watchlist, manual notes, risk distance and three desktop panes. On narrow screens at 760 px the layout switches views. | The two largest embedded data lines total about 7.96 MB. Browser decompression, IndexedDB getAll and full rescans burden phones. Keep research off-device. Existing desktop demo selection was checked. Mobile performance needs a device test. |
| Screening | 20/50/200 averages, pivot vs previous 20 highs, short range, volume contraction, inside weeks, power plays, VCP and weighted 63/126/252 relative strength. | The score uses fixed weights. The price and turnover screen can include unverified instruments. Weekly completion assumes Friday. No evidence these rank future returns. |
| Price history | CSV imports, local IndexedDB, consent-based TejHQ refresh when visible, optional Yahoo update, flagged joins, import and data controls. | The worker requests this and previous calendar year. It deletes symbols absent on the newest archive date, deduplicates by first row, rebases adjusted prices to each symbol's latest factor and appends raw snapshots. Previous-close checks do not guarantee action consistency. Yahoo applies its own split rescaling. Four calendar days of tolerance is not exchange-session validation. Never backtest this cache. |
| Research | Industry grouping, company notes, annual data, quarterly snapshots and filings. | Embedded MCapital data dated 13 December 2026 and present-day classifications lack a verified historical availability timeline. Exclude until versioned by release time. |
| Smart Money | Daily pivots confirmed two bars later, latest break, zones and sweep heuristics, 260-bar cap and stale labels. | No evidence of order flow. No strategy returns in the existing tests. A time cutoff alone cannot certify publication. |

## Data decision

Use the [TejHQ archive](https://huggingface.co/datasets/tejhq/indian-markets) for private exploratory work, subject to [provider terms](https://tejhq.dev/data-terms) and applicable exchange rights. No raw files, trades or daily ranks belong on Pages. The archive lags current trading. Do not splice a live quote onto this research series. The monthly liquidity list is distinct from a Nifty index. INE and EQ are only an equity proxy. Require independently dated instrument records before production.

Keep raw execution prices and cumulative factors separate. Relative returns and ranges use equally scaled prices within each observation. Volume stays in reported units. Raw turnover screens must use actual prices. Adjustments can be revised and may omit complex actions. A pinned publication is reproducible but is not a full vintage database. Identifier changes, suspensions and exits require explicit reconciliation. A missing exit must never silently become a winner or disappear.

## Priorities and gates

1. P0 / phase 1. Acquire content-verified annual prices, actions, identity intervals and monthly membership together. Preserve old partitions. Require ordered coverage, unique keys and valid OHLC and factors for research rows. Isolate invalid records and report every exclusion. Fail a refresh on a severe coverage drop. Independently reconcile every date with official exchange calendars, actions and delistings before production.
2. P0 / phase 2. Freeze ALPHA-001 before outcome analysis. Compare the tightness filter with matched ordinary momentum. Pre-register every change as a new version. Count all experiments including null results. Keep 2024 onward sealed for outcomes. Existing data quality checks can inspect dates and counts.
3. P1 / phase 3. Study 20% and 50% expansions with matched failures, conditioning on signal-date liquidity, sector and volatility. Require delisting outcomes, dated sectors and pre-specified sampling. Test early leadership and breadth transitions before adding complex features.
4. P1 / phases 4–5. Compare next-open, retest and breakout timing, stops and exits in a cash ledger with simultaneous positions, integer shares, circuit restrictions, gap fills and dated charges. Require reconciliation of cash and equity on every bar. Reject infeasible fills. Compare with equal-weight, exposure-matched and random entries plus licensed Nifty 500 TRI dates.
5. P1 / phase 6. Purge overlapping windows, use nested walk-forward selection, correct across the complete experiment family and stress costs. Open the reserved period once after a written decision. Reject a nonpositive lower confidence bound or dependence on one period or industry.
6. P2 / phases 7–9. Freeze prospective decisions before the next open, append separate outcomes, never backfill late lists. Require adequate independent observations, positive after-cost replication and a predeclared drawdown limit before considering promotion. Monitor degradation without automatically changing production rules. No live rankings from exploratory results.

The feasibility study uses a private CPU job, DuckDB and Python 3.11+. Limit DuckDB to 3 threads and 2.5 GB plus local spill. Budget several GB of free disk for cached revisions and temporary files. Reruns reuse exact content hashes. A private persistent host is needed for unattended refresh. The public Pages deployment remains static.

## Running the private job

Use a private Linux machine with persistent storage and a Python environment. Run from the repository root.

```sh
python3 -m pip install -r alpha/requirements.txt
python3 alpha/test_alpha.py
node scripts/test_smart_money.cjs
python3 alpha/run.py refresh
python3 alpha/run.py replay
```

The default private location is ~/.local/share/t1-alpha. An optional --private argument must point outside the checkout. Do not sync this folder to GitHub. Schedule the refresh command daily with a private task scheduler if available. No unattended service is installed by these commands. Refresh checks the delayed archive, not the current trading day. It reuses verified partitions even after an interruption. Verify validates a staged candidate without downloading it. Replay rechecks the accepted snapshot offline. The job requires a Linux file lock. It records completed and failed runs in experiments.jsonl. This is a local append log, not an immutable forward ledger.

Each refresh pins a provider revision and validates each file against its published SHA-256. Files are cached by content, including old versions. A candidate only replaces accepted.json after the data checks. Research output is written atomically after simulation, separately from data acceptance. Check the revision of research.json before pairing it with a newer acceptance. The script reruns the diagnostic to account for revisions. No per-symbol API loop. Recovery from a provider revision requires reviewing changed partitions rather than silently mixing versions.

## First audit and decision

Revision 8b4159592443c6773da8aa602d93e8ba9bf046a6. The 36 verified Parquet files occupied approximately 224 MiB. A warm refresh including validation and the pilot took about 10 seconds and offline replay about 6 seconds in this environment. These are observations, not service guarantees.

- 4 January 2010 to 30 October 2026. 6,688,640 EQ records across 4,177 observed dates and 4,174 distinct ticker strings. 13,821 EQ records have no ISIN. Symbols are not stable company IDs.
- 34,726 action records, 5,007 symbol intervals, 195 membership dates. The provider list ranks liquidity. It is not Nifty 500 membership. Identity and action files have structural checks, not full independent reconciliation.
- Two thin dates need calendar review. 16 May 2010 had 7 EQ rows and 11 November 2012 had 14. Source records are retained. The 2012 date affected two early lookback windows. Data from January 2024 onwards was inspected for quality only, not strategy outcomes.
- Read protocol.json for the frozen monthly comparison. The 25 and 50 basis points per side are research assumptions, not a reconstructed Indian fee schedule. Unavailable entries leave cash. For unresolved exits the comparison charges the tight basket a total loss and assumes flat principal for the control. These are sensitivity assumptions, not observed fills or mathematical bounds on performance. Monthly averages include idle cash. Resampling months is not proof of independence.

| Experiment | Period | Active months | Result |
|---|---|---:|---|
| ALPHA-001.v1 | 2013–19 | 38 / 84 | Insufficient. The original diagnostic included the thin 2012 date in warmup. |
| ALPHA-001.v1.1 | 2013–19 | 40 / 84 | Insufficient after excluding sparse warmup dates. The parameter set is unchanged. |
| Both versions | 2020–23 | 10 / 48 | Insufficient at both cost assumptions. Both paired intervals include zero. |

Five exit observations remain unresolved. Three switched from EQ to BE, another had no matching price by ticker and one had zero range. Do not infer a fill from another series. One control entry was missed. Both runs use the same data and count as one exploratory hypothesis, not two independent validations. Next step is independent reconciliation of the calendar, series changes and suspended or renamed names, then an execution ledger and benchmark alignment. No change to T1 scoring, capital allocation or signal display.
