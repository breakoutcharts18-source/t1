# Project ALPHA — Phase 0 Prioritized Issue Register

**Canonical repository:** `https://github.com/breakoutcharts18-source/t1` (rollback tag: `pre-alpha-v2` @ `9a7b219`)  
**Separate legacy reference:** `breakoutcharts18-source/terminal` (**not modified**)  
**Reference website:** `https://breakoutcharts18-source.github.io/t1/`  
**Audit date:** 20 December 2026  

---

## Reproduction Check (Pre-Fix Baseline)

- `python3 alpha/run.py replay` reproduced verbatim: `Data through 2026-10-30 | ALPHA-001.v1.1 insufficient` (revision `8b4159592443c6773da8aa602d93e8ba9bf046a6`).
- `alpha/reports/discovery_summary.json` confirmed `ALPHA-TIGHT10` validation (`2020–2023`) had **`kurt = 167.153`, `skew = +7.965`**. Deep diagnosis isolated **one single `+522.3%` (`74.74R`) trade (`2020-12-22 → 2021-04-27`, `bars=28`, `+19.28%` single-day portfolio jump on `2021-04-28`)** caused by `EQ→BE→EQ` missing-bar gaps (`85–145` calendar days, e.g. `PALREDTEC +290%`, `CYBERMEDIA +209%`, `OLECTRA +234.3%`, `CGPOWER +129.9%`) plus unadjusted demergers (`GFLLIMITED -93.8%`, `SUVEN -91.1%`, `ADANIENT -82.8%`, `NIITLTD -78.7%`). `data_health.json` counted **54** liquid-500 `|1d r| > 40%` rows (`28` gap-driven) and **226** continuity gaps `> 14` calendar days pre-2024.

---

## ALPHA Lab vs Browser Edge Lab — Methodology Reconciliation

| Dimension | Project ALPHA Lab (`alpha/research_lab.py`) | Browser Edge Lab (`scripts/trade_lab.js`) |
|---|---|---|
| Universe | Survivorship-free monthly liquid-500 (`tejhq/indian-markets`) | Browser cache (survivorship-biased; drops missing latest names) |
| Data span | `2013–2023` (`2024+` strictly sealed) | Loaded local bars only (no holdout seal) |
| Prices | `adj_close` / `open*af` (demergers unadjusted → **must quarantine!**) | Mixed adjusted archive + unadjusted daily snapshots + Yahoo rescaling |
| Delivery-% | **Included** (`2010–2026` official NSE `delivery/nse/`) | **Not included** |
| Costs | Statutory Indian delivery (`STT/stamp/exch/SEBI/GST/DP`) + tiered slippage (`1×` & `2×`) | Flat `0.30%` round-trip |
| Right-tail R | **Uncapped** (exposes real skew & anomaly kurtosis!) | Capped at `R_CAP = 10` (hides tail risk & outliers) |
| Max hold | Up to `120` sessions | `MAXHOLD = 60` sessions |
| Portfolio engine | Daily integer-share cash ledger, circuit locks, gap fills | Isolated trades (ignores capital limits & overlap) |
| Multiple testing | BH-FDR + Deflated Sharpe Ratio (`N` trials) | None on 108-combo optimiser |
| Sectors | **Excluded** (no PIT historical sectors) | Present-day sector labels (look-ahead bias!) |
| Calibration check | Brier vs base rate (**rejected uncalibrated model**) | AUC vs ext-only baseline + 3-bin spread |

**Conclusion:** Browser Edge Lab is useful strictly for *quick exploratory checks on loaded charts*. Production research conclusions must come **exclusively** from the server-side `alpha/` pipeline.

---

## Prioritized Issue Register

| ID | Severity | Status | Area | Root Cause | Solution & Evidence |
|---|---|---|---|---|---|
| **ISS-001** | **CRITICAL** | **FIXED** | Data / Backtest | Unadjusted demergers & `EQ→BE→EQ` missing-bar gaps (`54` liq-500 `\|r\|>40%` rows; `ALPHA-TIGHT10` `+522.3%` / `kurt=167.15` jump on `2021-04-28`). | Added `EQ+BE+BZ` continuity marks + `anomaly_quarantine` in `portfolio_sim.py` + entry/window guards in `research_lab.py` & `build_analogues.py`. Clean `ALPHA-TIGHT10` `2020–23`: `kurt` dropped **`167.15 → 5.5`**, `+28.0%` CAGR, `2.15` Sharpe, `-16.5%` DD, `0` anomaly jumps driving Sharpe. |
| **ISS-002** | **CRITICAL** | **FIXED** | UI / Honesty | `scripts/alpha_view.js:L76` falsely claimed `"Improves Sharpe in both 2013–19 & 2020–23"` (false for `BASE-MOM63` `1.34→1.17` & `ALPHA-TIGHT10` `2.15→2.12` in clean `2020–23`). | Replaced header in `alpha_view.js` & `alpha-lab.html` with exact audit-corrected text + added regression check in `scripts/test_upgrade.cjs`. |
| **ISS-003** | **CRITICAL** | **FIXED** | Stock Selection | `scripts/alerts_briefing.js:L78` lacked `!x.failed && !x.excluded`, letting failed breakouts leak into Priority Setup Candidates. | Filtered strictly on `!x.stale && !x.failed && !x.excluded`, added separate *Excluded (Failed Breakouts)* callout & `SAMPLE DATA ONLY` banner, plus regression assertions in `test_upgrade.cjs` & `test_daily_picker.py`. |
| **ISS-004** | **CRITICAL** | **FIXED** | Autonomous Ops | Opening `t1/` showed synthetic `DEMO-*` prices with no precomputed daily stock selections until manual Sync. | Built `alpha/daily_picker.py` + scheduled `.github/workflows/nse-pages.yml` generating `data/daily_picks.json` (`2026-12-18`, `2,803` EQ, `FRESH`), powering default **`Today`** landing view (`scripts/today_desk.js`) with zero silent demo fallback. |
| **ISS-005** | **HIGH** | **FIXED** | Research / Engine | No published Data Health JSON verifying provider, session, delivery-%, ISINs, or anomalies. | Built `alpha/data_health.py` → `alpha/reports/data_health.json` (`7/7` gates passed, `100.0%` delivery join & post-2012 ISIN coverage) + `alpha/test_data_health.py` + live UI panel inside `Today` & `ALPHA Lab`. |
| **ISS-006** | **HIGH** | **FIXED** | Feature / Analogue | No historical Trade DNA analogue lookup linking clean 2013–2023 matched outcomes to daily candidates. | Built `alpha/build_analogues.py` → `alpha/reports/analogues_index.json` (`256,268` clean obs, `9` setups, `104` DNA tiers, `fail_5d_n >= 15` honesty gate, `2024+` sealed, zero tickers/raw prices). |
| **ISS-007** | **HIGH** | **FIXED** | Repo Hygiene | 10 compiled `__pycache__/*.pyc` binaries committed in `9a7b219`; no root `.gitignore`. | Added root `.gitignore` and removed tracked `.pyc` files (`git ls-files '*.pyc'` empty). |
| **ISS-008** | **MEDIUM** | **OPEN (LOW)** | Console Noise | Optional external feeds `data/business-story.json` & `data/quarterly.json` return 404 when absent. | Non-fatal optional feeds; documented honestly. Base `test_terminal_ui.py` invariants preserved. |
| **ISS-009** | **MEDIUM** | **MITIGATED** | Series / Delisting | `6,317` `EQ→BE`, `6,200` `BE→EQ`, `117` `EQ→BZ` pre-2024 switches broke `EQ`-only simulations. | Fixed in `research_lab.py` via `EQ+BE+BZ` deduplicated continuity (EQ-only fresh entries) and quantified in `data_health.json`. |
| **ISS-010** | **MEDIUM** | **MITIGATED** | PIT Data Gap | No PIT historical sector or quarterly earnings archive exists in TejHQ; embedded `mcFull`/`mcapitalData` is dated `2026-12-13`. | `mcFull`/`mcapitalData` strictly excluded from pre-2024 backtests; used *only* for clearly timestamped contemporary Fundamental Alpha & industry medians. |
| **ISS-011** | **LOW** | **PASSED** | Security | Static scan checked `eval`, `new Function`, plain `http://`, tokens, and raw-price leaks. | Zero secrets, zero `eval`, zero raw Parquet/prices in repo; CI leak check expanded to all JSON reports. |
