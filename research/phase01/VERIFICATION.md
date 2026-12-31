# Verification record

1 January 2027 IST • Upstream `8bbe288` • Local code through `1cd611cb70ce3135da906b2dcc53208625af646e`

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

## Interpretation and remaining gates

* The independent swing sample recomputes Wilder ATR, EMA20, trend and stops for 20-day breakout, 52-week high with volume and VCP. It checks gap fills, stop/target order, dates, days, gross, legacy net, risk and R for rr3_40, rr2_20, time5 and time10. Up to three deterministic examples per strategy are inspected. Truncated horizons are censored. Intraday replay checks saved entry, implied risk and 2R paths only.
* A unique event groups symbol and entry day for swing or symbol, epoch and side for intraday within each timeframe. Strategy and variant keys progressively add strategy and exit or trend. Overlap remains possible even after deduplication. The ledger cannot establish actual trades on a broker account.
* Baselines break continuity at missing sessions, zero volume, action dates and extreme jumps. A broad participation calendar is only a proxy. Swing entries use the as-of top 260 by median 20-day turnover after 220 observations. The equal-weight proxy uses available continuous segments. The fixed strategy results retain the native per-symbol busy rule, including potential blocking by a prior simulation outside the daily selection. This affects historical comparability. H10 screen means are pooled overlapping observations. A fully matched portfolio benchmark remains outstanding.
* Independent cash scenario assumptions are ₹10 lakh, at most ten positions, no same-day cash recycling, 0.75% initial-capital risk, 1% median turnover cap and one position per name. Unresolved exits retain reservations. No dated sector cap is inferred. Realised cash is partial and no total portfolio return is reported. Locked bars, illiquidity, action uncertainty and delisting losses need further review.
* [Published Indian cash charges](https://zerodha.com/charges/) anchor a fixed contemporary scenario. Delivery brokerage is zero, intraday brokerage is the lower of 0.03% and ₹20 per order, STT is 0.1% both sides for delivery or 0.025% on intraday sale, buy stamp is 0.015% or 0.003%, exchange 0.00307%, SEBI ₹10/crore, GST 18% on applicable components, and DP ₹15.34 per delivery sale. Slippage tiers are 5/12/25 bps per side at ₹50 crore, ₹10 crore and below or unknown turnover. These are research assumptions. Historical schedules, per-day DP aggregation, actual brokerage and impact require separate reconciliation.
* All measurements above came from public snapshots or offline fixtures on Linux. Windows batch execution, the owner's files, completed trades on actual raw data, current broker permissions, independent quotes, full live sweeps, and Telegram network delivery remain unverified. No return, edge, standalone winner discovery or 60–90 second SLA has been established.
