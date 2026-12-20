# Project ALPHA — Phase 0 Comprehensive Audit of T1

**Repository audited:** `https://github.com/breakoutcharts18-source/t1` (HEAD `0329591`)  
**Website:** `https://breakoutcharts18-source.github.io/t1/`  
**Scope:** Strictly isolated to `t1`. Production `breakoutcharts18-source/terminal` is untouched.  
**Audit date:** 20 December 2026  

---

## 1. Current Architecture & File Inventory

| Path | Size / Status | Role & Verified State |
|---|---|---|
| `index.html` | 8.14 MB | Base Market Workspace HTML + embedded `mcapitalData` (dated 13 Dec 2026) + 1 `<script src="./scripts/smart_money.js">` tag. **Does NOT currently load** `trade_lab.js`, `swing_engine.js`, `swing_desk.js`, or `chart.js`. |
| `scripts/smart_money.js` | 12.4 KB | Daily price-action heuristics (BOS/CHoCH, FVG, equal-level sweeps, 2-bar pivot confirmation). **Passing** (`node scripts/test_smart_money.cjs`). |
| `scripts/trade_lab.js` + `trade_lab_ui.js` | 33.2 KB | Client-side breakout lab (9-feature logistic regression, 3×6×6 optimiser, sector setup matrix). **Passing** (`test_trade_lab.cjs`, `test_trade_lab_audit.cjs`). |
| `scripts/swing_engine.js` + `swing_desk.js` + `chart.js` + `swing.css` | 78.9 KB | Swing presets, canvas chart, journal UI. **Broken test:** `test_swing.cjs` fails (`Cannot find module './tradebook.js'`). |
| `scripts/apply_swing.py` | 3.2 KB | Build-time patch script. **Broken:** imports `from apply_studio import studio` (missing in T1). |
| `scripts/test_eod.py` | 3.1 KB | Orchestrator. **Broken:** references 16 files absent from T1 (`apply_theme.py`, `apply_eod.py`, `test_screen.cjs`, `validation/*`, etc.). |
| `github-changes.zip` | 56.2 KB | **Redundant duplicate** of files later extracted into `scripts/` (`0329591`). Safe to remove when cleaning repo. |
| `.github/workflows/` | **Missing** | `README.txt` claims `"NSE health and Pages"` runs on `main`, but **no workflow exists in T1**. |
| `alpha/` | 9 files (28 KB) | Isolated private research pipeline (`archive.py`, `quality.py`, `study.py`, `run.py`, `protocol.json`, `protocol-v1.json`, `test_alpha.py`). **Passing** (8/8 unit tests after installing `duckdb==1.4.3`). |

---

## 2. Historical Data Quality & Newly Discovered Sources

Auditing the pinned `tejhq/indian-markets` Hugging Face dataset (`8b4159592443c6773da8aa602d93e8ba9bf046a6`, updated 18 Dec 2026, 106 files) revealed **major unused research data** beyond what `alpha/archive.py` previously downloaded:

| Tree | Coverage | Contents | Status in T1 |
|---|---|---|---|
| `prices_adjusted/nse_2010..2026` | 17 yrs (`2010-01-04` → `2026-10-30`) | Raw bhavcopy (`EQ`, `BE`, `BZ`) + `adj_factor_cumulative`, `adj_close`, `turnover`, `trades` (2012+) | Used (`EQ` only — ignores `BE`/`BZ` series switches!) |
| **`delivery/nse/year=2010..2026`** | **17 yrs (`2010` → `2026`)** | **Official NSE `delivery_qty` and `delivery_pct` for `EQ`** | **UNUSED — highest-value addition!** |
| `actions/nse_2010..2026` | 17 yrs | Dividends, splits, bonus, rights, buybacks, demergers, mergers | Downloaded; structural check only |
| `symbol_history/nse.parquet` | Full history | Contiguous `(isin, symbol, valid_from, valid_to)` rename intervals | Downloaded; structural check only |
| `universe/nse_liquid.parquet` | 195 monthly snapshots | Survivorship-bias-free top-500 by trailing 63D mean turnover | Used (liquidity proxy, **not** official Nifty 500) |
| `metrics/nse_2010..2026` | 17 yrs | Rolling returns, 52W highs/lows, 20D/60D volume & turnover | Optional cache (recomputable causally from `prices_adjusted`) |

**Documented Data Limitations (Honest Constraints):**
1. **No point-in-time sector/industry or quarterly earnings history** in `tejhq/indian-markets`. The embedded `mcapitalData` and `mcFull` in `index.html` (dated Dec 2026) **must remain excluded** from historical backtests until point-in-time vintage feeds exist.
2. **Pre-2012 raw bhavcopy** lacks `isin` and `trades` (derived trees backfill ISINs for continuous symbols only; pre-2013 is kept for warmup, discovery starts `2013-01-01`).
3. **Demergers, rights, buybacks, and mergers** are *not* adjusted in `adj_factor_cumulative` (unlike Yahoo), so extreme unadjusted gaps must be flagged/audited.
4. **Thin sessions:** `2010-05-16` (7 EQ rows) and `2012-11-11` (14 EQ rows) require explicit calendar filtering (`>= 500` EQ rows).
5. **Licensing:** Exchange-derived TejHQ data is free for **personal research only**; **never** commit raw Parquet, daily prices, trades, or daily rankings to this public GitHub repository. All raw data lives privately outside the repo (`~/.local/share/t1-alpha`).
6. **Series transitions & unresolved exits:** 5 exits in `ALPHA-001` were unresolved (3 `EQ→BE` transitions, 1 ticker gap, 1 zero-range locked bar). Including `BE`/`BZ` in audit reconciliation separates genuine delistings from surveillance-series shifts.
7. **Benchmark gap:** Official Nifty 500 TRI historical data is not in `tejhq/indian-markets`. Until licensed benchmark dates are connected, Project ALPHA benchmarks against (a) **equal-weight liquid-500 monthly rebalance**, (b) **simple 63D & 126D momentum baselines**, and (c) **exposure-matched randomized-entry baselines**.

---

## 3. Critical Methodological Weaknesses Found

1. **Right-tail truncation (`R_CAP = 10` in `trade_lab.js`)**: Artificially hides 15R–40R asymmetric outliers — destroying the very phenomenon that drives long-term momentum compounding.
2. **Isolated-trade evaluation vs cash-constrained portfolio ledger**: Neither `trade_lab.js` nor `alpha/study.py` enforces daily cash accounting, integer shares, simultaneous position caps, circuit locks, gap-through stops, or opportunity cost of tied-up capital.
3. **Unrealistic flat execution cost (`0.3%` in `trade_lab.js`)**: Omits statutory Indian cash-equity charges (STT 0.1% each side, stamp duty 0.015% buy, exchange 0.00297%, SEBI 0.0001%, GST 18%, DP ₹15.93 sell), liquidity-tiered spread/slippage, and overnight gaps.
4. **Multiple-testing bias (`108` combos in `trade_lab.js`)**: Picks `ranked[0]` out of 3×6×6 rules on a single 70/30 split with **no Benjamini-Hochberg FDR, Holm-Bonferroni, or Deflated Sharpe Ratio**.
5. **Look-ahead sector bias (`trade_lab.js` `sectorSetup`)**: Uses present-day sector assignments on historical dates.
6. **Horizon cap (`MAXHOLD = 60` in `trade_lab.js`)**: Cuts off 60–120 trading session trend winners before major moves mature.
7. **Browser-cache survivorship & splicing bias**: T1's client worker drops symbols missing from the latest snapshot and splices Yahoo-adjusted quotes onto TejHQ history. **Never backtest the browser cache.**
8. **Single-hypothesis scope (`alpha/study.py`)**: Only tests `ALPHA-001.v1.1` (fixed 10D tight base vs 63D momentum, 10D hold) — no delivery-%, VCP, 52W-high, pullback, early-leadership, failed-breakdown, stop/exit, or regime comparisons.
9. **Public/private hygiene**: No `.github/workflows` CI checks, no tamper-evident forward paper-trading ledger, and no automated edge-deterioration monitor.

---

## 4. Highest-Value Research Opportunities & Prioritised Experiment Backlog

| Priority | ID | Hypothesis / Study | Data Ready? | Acceptance Gate |
|---|---|---|---|---|
| **P0** | `ALPHA-INFRA` | Delivery-% archive ingestion, `EQ/BE/BZ` reconciliation, statutory Indian cost model, daily cash-ledger simulator, BH-FDR / DSR validation | Yes (TejHQ pinned) | Cash reconciles `< 1e-6` every bar; zero look-ahead tests pass |
| **P0** | `ALPHA-WINNERS` | Reverse-engineer 10/20/30/50/100/200% expansions (20/60/120d) vs matched failures at `t-60, t-40, t-20, t-10, t-5` | Yes (2013–2023) | Effect persists in both `2013–19` & `2020–23`, BH `q < 0.05` |
| **P0** | `ALPHA-002..012` | Head-to-head cash-ledger battery: EW-500, Mom-63, Mom-126, 52W-High, VCP, Tight-10, Pullback-20, Retest, Inside-Bar, **Delivery-Surge**, **Early-Leadership**, **Failed-Breakdown** | Yes (2013–2023) | Net positive CAGR & Sharpe > EW-500 & simple Mom baseline after 1× & 2× costs, `BH q < 0.05`, positive in both splits |
| **P1** | `ALPHA-EXITS` | Entry timing, Stop distance (`none`, `7%`, `2×ATR`, `3×ATR`), Exit architecture (`10D`, `20D`, `60D`, `SMA20`, `3×ATR trail`, `2R cap`) | Yes (2013–2023) | Superior Calmar + net expectancy without top-5 winner fragility |
| **P1** | `ALPHA-REGIME` | Causal regime classification (Strong / Mixed / Weak / Early Recovery / Exhaustion) + exposure gating | Yes (2013–2023) | Reduces Max DD materially while preserving >= 80% upside CAGR |
| **P1** | `ALPHA-FB` | Purged logistic false-breakout model incorporating **delivery-%** vs extension-only baseline | Yes (2013–2023) | Test AUC ≥ `extAuc + 0.02`, Brier < base rate, calibrated deciles |
| **P2** | `ALPHA-FWD` | Append-only SHA-256 hash-chained forward paper-trading ledger (2024+ untouched holdout stays sealed until formal unseal!) | Ready (infrastructure) | ≥ 60 independent prospective cohorts before promotion |
| **P2** | `ALPHA-SEC/FUND` | Point-in-time sector rotation & quarterly earnings acceleration | **Blocked** (needs PIT vendor/archive) | Documented limitation; excluded until PIT dates exist |

---

## 5. Partition Discipline & Compute Budget

- **Warmup:** `2010-01-04` to `2012-12-31` (dates with `< 500` EQ rows excluded).
- **Discovery (in-sample):** `2013-01-01` to `2019-12-31` (7 full years — includes 2013 taper tantrum, 2014–15 bull, 2016 demonetisation, 2017 mania, 2018–19 midcap bear).
- **Out-of-sample diagnostic:** `2020-01-01` to `2023-12-31` (4 full years — COVID crash/V-recovery, 2021 bull, 2022 bear, 2023 broad recovery).
- **Final untouched holdout (SEALED):** `2024-01-01` onward. **Zero outcome queries run on 2024+.**
- **Compute footprint:** DuckDB 1.4.3 (3 threads, 2.5 GB cap, local spill), ~260–340 MiB private cache including `delivery/nse/`. Full 11-year battery runs in ~1–3 minutes on a standard CPU VM.

---

## 6. Explicit Rejection & Unsealing Policy

- Any strategy failing `2020–2023` net of statutory Indian costs + liquidity slippage is **rejected** (retained permanently in `experiments.jsonl` / `registry.jsonl`).
- Any strategy whose entire excess return vanishes when removing its top 5 trades is flagged **concentrated / fragile**.
- Multiple-testing adjustment (Benjamini-Hochberg FDR + Deflated Sharpe Ratio) applies across the **entire experiment family**, never per cherry-picked winner.
- **2024–2026 holdout** may only be opened **once** after freezing the final candidate protocol in writing and verifying official calendar / corporate-action / Nifty 500 TRI reconciliation.

---

## 7. First Pre-2024 Empirical Findings (Aggregate, Holdout 2024+ SEALED)

Source: `tejhq/indian-markets` pinned rev `8b4159592443c6773da8aa602d93e8ba9bf046a6` (`prices_adjusted` + 17-year `delivery/nse/`), **2,722 sessions (`2013–2023`)**, integer shares, statutory Indian delivery costs (`1×` & `2×`), circuit-lock carry-forward, zero right-tail R truncation. Full JSON: `alpha/reports/discovery_summary.json` (interactive view: `alpha-lab.html`).

### Key Evidence
1. **Causal market-breadth regime gating (`100%` Strong/EarlyRecovery, `50%` Mixed, `0%` Weak) was the highest-leverage finding — improving BOTH `2013–2019` discovery AND `2020–2023` out-of-sample Sharpe across every swing strategy:**
   - `ALPHA-52WH`: `2013–19` `+5.06% → +15.61%` CAGR (`DD -27.1% → -21.8%`, `Sh 0.40 → 1.02`) | `2020–23` `+36.40% → +47.10%` (`DD -27.6% → -19.1%`, `Sh 1.63 → 1.96`, `Calmar 1.32 → 2.46`).
   - `ALPHA-TIGHT10`: `2013–19` `+5.36% → +11.35%` (`Sh 0.63 → 1.26`) | `2020–23` `+23.62%` (`DD -16.7% → -12.9%`, `Sh 1.95 → 2.10`).
   - `ALPHA-DELIV`: `2013–19` `+5.85% → +9.30%` (`DD -20.6% → -11.6%`, `Sh 0.61 → 1.04`) | `2020–23` `+21.80%` (`DD -22.1% → -20.4%`, `Sh 1.71 → 1.77`).
2. **Official NSE delivery-% (`deliv20`) genuinely matters:** `ALPHA-DELIV` delivered `+5.85%` (`Sh 0.61`) ungated in tough `2013–19` markets, and in the purged false-breakout model (`n = 38,006` breakouts), `deliv20` carried the single largest stabilizing weight (`-0.256`, twice `abv_sma50_pct`). However, the logistic model **did not pass calibration** (`Brier 0.2446 > base 0.2285`), so probability outputs remain **rejected from production** until recalibrated.
3. **Popular ideas cleanly rejected on evidence:**
   - `ALPHA-EARLYLEAD` (buying high-RS near highs *during* Weak/Mixed breadth): `-5.69%` CAGR / `-48.2%` DD in `2013–19` — **do not fight weak breadth**.
   - `ALPHA-PULL20` (`-2.76%` / `-62.6%` DD in `2013–19`), `ALPHA-FAILBD` (`-4.55%` in `2013–19`, `-1.64%` at `2×` costs in `2020–23`), `ALPHA-INSIDE` (failed `2020–23` replication: `Sh 0.64`).
   - `ALPHA-VCP`: fragile concentration (`36.4%` of gross profit from top 5 trades) and `-6.5 pp` CAGR drop under `2×` cost stress.
4. **Exit discipline:** Capping `BASE-MOM63` at `2R` collapsed CAGR from `30.81% → 9.71%` (`time10_nostop`), while `ALPHA-52WH` with `sma20_pct7` (`36.40%`, `Calmar 1.32`) dominated `time10` (`9.28%`) and `atr_trail_atrstop` (`-3.88%`).
5. **Anti-delusion benchmark check:** `BASE-EW500` returned `+35.15%` (`Sh 1.91`) and 30 random picks averaged `+28.62%` median (`Sh 1.53`) in `2020–23`. Only strategies combining **positive `2013–19` CAGR, robust `2×` cost survival, low concentration, AND breadth-regime risk control** warrant advancing to Phase 6 walk-forward refinement and pre-registered single-shot `2024+` holdout testing.
6. **Bug caught & fixed during self-audit:** DuckDB `percent_rank()` inside `CASE WHEN` polluted `rs_pct` with non-liquid rows (`max = 0.566`). Replaced with a filtered `rs_ranks` CTE + hard runtime assertion (`0.45 ≤ mean ≤ 0.55`, `max ≥ 0.99`).

