# Verification record

1 January 2027 IST • Upstream `8bbe288` • First export revision `05b533f` and follow-up tests

## Reproduction

Run from the repository root. These checks are offline. The full paper suite uses its existing Linux renderer. The Windows menu uses the portable checks.

```sh
node --test scripts/test_paper.mjs scripts/test_intraday.cjs scripts/test_swing_lab.cjs scripts/test_three_bo.cjs scripts/test_lab_costs.cjs scripts/test_live_overlay.cjs research/phase01/parity.cjs research/phase01/test_live.mjs
python research/phase01/test_research.py
python scripts/test_fetch_live_yahoo.py
python scripts/test_lab_costs_parity.py
python alpha/test_three_patti.py
node scripts/build_app.mjs _build_local --mode eod
```

| Check | Observed |
|---|---|
| Combined Node 24 suite | 58 passed, 0 failed, 0 skipped. Includes five new strategy tests and six live-data tests |
| Python 3.12 with pandas 2.2.3 | 12 research tests and 9 Yahoo tests passed. Python 3.13.5 syntax compilation passed separately |
| Prior cost and 3 Patti checks | Six original Python/JS cost cases agree within ₹0.01. Python 3 Patti checks passed |
| Isolated linked worktree | Two synthetic files, 320 daily and 75 intraday bars. One synthetic entry, two exit rows. Both reconstructed independently. Missing intraday reference blocked execution. Missing ALPHA archive and Bhavcopies were explicit |
| Lifecycle and privacy | Evidence, a simulated interrupted validation resumed via 7, baseline, export, start and stop passed. ZIP integrity checked. Cached view HTTP 200, settings HTTP 404. All four fixture inputs had identical hashes afterward |
| Failure handling | 429 cooldown prevented repeat requests. Future, stale, regressing and malformed quotes, incomplete candles and wrong versions were suppressed. A 135-second observation was recorded without queuing. Off-hours invocation refused network access |
| Production | Rebuilt EOD HTML matched deployed HTML byte for byte. No production code, workflow, data branch or private channel modified |

## First Windows export and follow-up

The Windows evidence from `05b533f` passed archive CRC, manifest ID, earlier manifest, source fingerprint, file membership and recomputed validation totals. All six reported suites passed. Only a Market Lab swing table was present. The replay checks matched, but alphabetical sampling concentrated them on one symbol and repeated the same entries. The export had no raw reference comparisons. No optional live or baseline results were supplied. Input bytes were not transferred for verification.

* `audit.session_calendar` now overrides peer participation with known closures. NSE [CMTR/72260](https://nsearchives.nseindia.com/content/circulars/CMTR72260.pdf) closed 15 January 2026. [CMTR/72349](https://nsearchives.nseindia.com/content/circulars/CMTR72349.pdf) opened 1 February 2026. Preserve unexpected observations and count conflicts by date. Do not use the original missing-session total as a count of exchange outages.
* A single daily session or at most one intraday bar per session triggers a separate coverage flag. Baseline preparation excludes these inputs. Grid counts describe timestamps only. A zero-volume or locked bar may be unusable.
* Follow-up fixtures passed 17 Python research tests and 58 Node tests. The review path tested actual pinned public CSV bytes through a local transport fixture and synthetic bars. The three files parsed to 2,817, 2,834 and 2,834 EQ rows in date order. The catalogue contained 1,424 records. A second check reused all four files. A bad digest and a simulated failure did not replace existing inputs. Private inputs remained byte-identical and the output ZIP contained only the six expected JSON files.
* Pending on Windows are the revised sample, corrected counts and same-date OHLC comparison. The public reference check can verify symbol overlap without the raw cache. It cannot certify the prices on the PC.

## Interpretation and remaining gates

* The independent swing sample recomputes Wilder ATR, EMA20, trend and stops for 20-day breakout, 52-week high with volume and VCP. It checks gap fills, stop/target order, dates, days, gross, legacy net, risk and R for rr3_40, rr2_20, time5 and time10. The revised sample chooses up to two distinct events per rule and exit across earlier and later observations, preferring previously unused symbols. Up to 24 swing events and 12 intraday events per book are checked. Selection ignores performance. This conditional sample cannot detect missing trades rejected by the original strategy. Truncated horizons are censored. Intraday replay checks saved entry, implied risk and 2R paths only.
* A unique event groups symbol and entry day for swing or symbol, epoch and side for intraday within each timeframe. Strategy and variant keys progressively add strategy and exit or trend. Overlap remains possible even after deduplication. The ledger cannot establish actual trades on a broker account.
* Baselines break continuity at missing sessions, zero volume, action dates and extreme jumps. A broad participation calendar is only a proxy. Swing entries use the as-of top 260 by median 20-day turnover after 220 observations. The equal-weight proxy uses available continuous segments. The fixed strategy results retain the native per-symbol busy rule, including potential blocking by a prior simulation outside the daily selection. This affects historical comparability. H10 screen means are pooled overlapping observations. A fully matched portfolio benchmark remains outstanding.
* Independent cash scenario assumptions are ₹10 lakh, at most ten positions, no same-day cash recycling, 0.75% initial-capital risk, 1% median turnover cap and one position per name. Unresolved exits retain reservations. No dated sector cap is inferred. Realised cash is partial and no total portfolio return is reported. Locked bars, illiquidity, action uncertainty and delisting losses need further review.
* [Published Indian cash charges](https://zerodha.com/charges/) anchor a fixed contemporary scenario. Delivery brokerage is zero, intraday brokerage is the lower of 0.03% and ₹20 per order, STT is 0.1% both sides for delivery or 0.025% on intraday sale, buy stamp is 0.015% or 0.003%, exchange 0.00307%, SEBI ₹10/crore, GST 18% on applicable components, and DP ₹15.34 per delivery sale. Slippage tiers are 5/12/25 bps per side at ₹50 crore, ₹10 crore and below or unknown turnover. These are research assumptions. Historical schedules, per-day DP aggregation, actual brokerage and impact require separate reconciliation.
* Original development tests used public snapshots or Linux fixtures. Broker permissions, independent quotes, full live sweeps and Telegram network delivery remain unverified. No return, edge, standalone winner discovery or 60–90 second SLA has been established.
