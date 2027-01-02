# T1 Screener Implementation Map

**Note:** Strategy definitions and parameters were **not** altered or optimized. Pure engineering bugs fixed on `engineering/production-reliability` are tagged `[FIXED]`; semantic/parity discrepancies requiring quantitative research sign-off are tagged `[RESEARCH DECISION]`.

---

## 1. Intraday Pivot Screens (`scripts/intraday_engine.js`, `scripts/intraday_feed.cjs`, `scripts/paper/screens.mjs`)
- **Universe:** Upstox NSE instrument master (`NSE_EQ`/`EQ` with active `NSE_FO`/`FUT` equity contract `< +120d`), capped `50..500`.
- **Reference periods:** Completed prior calendar month (`prevMonth`), completed Mon–Sun week, prior session `p.day` with `nextSession === date`.
- **Formulas:** `pivot = (mH+mL+mC)/3`, `r1 = 2*pivot - mL`, `s1 = 2*pivot - mH`; `h4 = c + 0.55*(h-l)`, `l4 = c - 0.55*(h-l)`, `weekH4 = wC + 0.55*(wH-wL)`; `daySum = c + 0.55*(h+l)`, `weekSum = wC + 0.55*(wH+wL)`; `openLevel = 2*((h+l+2*open)/4) - l`.
- **Signals:**
  - `bull` (5m): `r.c <= r.r1`, `c > r.r1`, `c > r.h4`, `c >= openLevel`, `c > r.weekH4`.
  - `bear` (5m): `r.c >= r.s1`, `c < r.s1`, `c <= r.l4`, `c <= openLevel`, `c < r.daySum`, `c < r.weekSum`.
  - `wave` (3m): `prev <= r.r1 && c > r.r1`, `r.r1 > r.h || r.r1 > r.c`, `t` in `[09:30..10:45]` or `[12:45..14:45]` IST inclusive; Wilder Supertrend `13×2.7` & `15×3` attached (warmed from prior session 3m bars).
- **Defects:**
  - `[FIXED]` `combine()` allowed stale higher-priority Yahoo bars to overwrite fresher Groww/NSE bars (`FIX-05`).
  - `[RESEARCH DECISION]` `daySum`/`weekSum` add `(h+l)` instead of `(h-l)`, making them non-binding; commented as matching screenshot spec.
  - `[OPEN]` Supertrend `count === length` leaves `up = false` until `count > length` (`intraday_engine.js:115`).
  - `[OPEN]` Alert pipeline requires `hit.first === hit.t && hit.t === last.t && status === 'Delayed'`, whereas `intraday_view.js` displays earlier session matches & re-entries.
  - `[OPEN]` Session-end boundary: `intraday_engine.js:179` marks `>= 930` `'Historical'`, while `entry_monitor.js:482` & `swing_board.js:230` treat `<= 930` as open.

## 2. 3BO / 3 Patti (`scripts/three_bo.cjs`, `alpha/three_patti.py`)
- **Executable rules:** Rally `2..5` sessions ago (`> +5%`, `v > 0`); pause closes within `[rally.open, rally.close*1.02]`; last 2 vols `< limit * rally.vol` (`0.5` base, `0.4` dry40, `0.6` dry60); `close > previousPivot` (weekly); 9D vol ratio `<= 1.5`; Wilder RSI(14) rounded `>= 55`; `close > EMA 10/20/50/200`. Pro: `rs >= 80`, rally vol `>= 1.5x` prior 20D, pause range `<= 6%`.
- **Parity discrepancies `[RESEARCH DECISION]`:**
  - `three_bo.cjs:83-85` **includes current bar** in 9D vol avg and **rounds to 1 dp** (`1.549 → 1.5` passes). `alpha/three_patti.py:100-101` **excludes current bar** and compares **unrounded**.
  - `alpha/three_patti.py:84,86` pre-rounds `rally_volume_multiple` and `pause_range_pct` to 2 dp before Pro check; JS compares unrounded.
  - `three_bo.cjs:152-153` backtest filters to `last === latest` (survivorship bias unless historical membership map supplied).
  - Pause range ignores intraday wicks (close-only); RSI rounding lets `54.5` pass.

## 3. Core Indicators & Radar (`scripts/core/indicators.js`, `scripts/daily_radar.js`, `scripts/scan_engine.js`, `scripts/smart_radar.js`)
- `raw = 0.5*ret(63)+0.3*ret(126)+0.2*ret(252)` (`n >= 253`), average-tie RS 1..99. `adr = mean((h/l-1)*100)` (`scan_engine.js` uses `(h-l)/c*100`). `turn = mean(c*v)/1e7`. `pivot = max(high, -21..-1)`. `triggered`: `0 <= gap <= 5 && prevClose < priorPivot`. `vcp`: `r1>r2>r3<=8 && vol5/50<=0.65 && c>s50>s200 && near>=-15`.
- **Defects:**
  - `[FIXED]` Zero-volume denominators in `indicators.js:70-71` returned `Infinity` (`FIX-19`).
  - `[OPEN]` `indicators.js:82-84` & `swing_engine.js:35` drop Thursday-ending week if Friday is a holiday.
  - `[OPEN]` `scan_engine.js:15` `rvol50` **includes current bar**; `smart_radar.js:226` mixes `scan.rvol50` with `indicators.rvol20` (excludes today).
  - `[OPEN]` `smart_radar.js:272` uses `3.5%` actionable pivot chase cap vs `3.0%` in `aplus_screener.js`/`lab_costs.js`; `canslim` preset checks `>= 15%` vs `>= 25%` in `scan_engine.js:97`.
  - `[OPEN]` `daily_radar.js:145` lacks `h > l` circuit-lock guard on 10-sleeve fills.

## 4. A+ Screener (`scripts/aplus_screener.js`, `t1-aplus-r2`)
- **Defaults:** `minPrice: 50`, `minTurnCr: 5`, `minRs: 85`, `maxOffHighPct: 15`, `maxAdrPct: 6`, `c > s50 & s200`, `s50 > s200`. Score 100 = Price 20 + Volume 15 + Base 15 + Fund 20 + Sector 10 + Risk 20.
- **Defects:**
  - `[FIXED]` `evaluateStock` checked dead `'HIGH'` instead of `'ELEVATED'` emitted by `red_flags.js:164` (`FIX-14`).
  - `[FIXED]` Negative OBV threshold sign inversion (`FIX-14`).
  - `[OPEN]` Stage ordering (`945-956`): `CONFIRMED BREAKOUT` fires before `>18% above SMA50` `EXTENDED` check.
  - `[OPEN]` `close < pivot && close < s50` labels non-breakout stocks `'FAILED'`.
  - `[OPEN]` Dead pattern/trend label mismatches (`'Pullback to MA Support'`, `'IPO Base'`, `'Loose / Wide Base'`, `TREND_CODES`); SMA-ATR instead of Wilder; `evaluateUniverse` drops `bars`/`benchBars` when `pre` exists (leaving RS-line breakout flags always `false`/`null`).

## 5. 5-Pillar Scanner (`scripts/genesis_2x.js`)
- Weights `{growth:30, quality:25, valuation:20, technical:15, safety:10}`, neutral-prior shrinkage (`50`). `hardExclude` caps at `39.9` (`de>2.5`, `pledge>35`, `pe>100` unless `patYoy>40`, `promDelta<-5`, `lastQ[2]<0`).
- `[OPEN]` Falls back to wall-clock `Date.now()` when `tech?.date` missing; generic `industry` masks financial keywords in `name`; PEG proxy uses single-quarter YoY PAT.

## 6. Swing Lab & Swing Engine (`scripts/swing_lab_engine.js`, `scripts/swing_engine.js`, `local-companion/market-lab/lab/swing.py`)
- **23 strategies** on top 260 liquid NSE names (`>=220` sessions), `simCombo: vcp|rr3_40` (3R / 40D).
- `[FIXED]` `market-lab/lab/swing.py:18` double-charged 18% GST on DP (`FIX-25`).
- `[FIXED]` `swing_engine.js` 2027 holiday calendar (`FIX-02`).
- `[OPEN / RESEARCH DECISION]` `entry_monitor.js:324` doc says `3.6×ATR`; `swing_lab_engine.js:397,570` executes `3.5×ATR`; `market-lab/lab/swing.py:199` executes `3.6×ATR` (docstring says `1.8 ATR`).
- `[OPEN]` `simulatePortfolio` keeps `d_out === lastDate` trades in `openPositions`; `runFullLab` sorts 350-cap by history length (survivorship bias) and lacks IS/OOS purge/embargo; `hammer` flags flat bars (`o=h=l=c`); `sma200Rising` defaults `1` when `i < 220`; `mr5` triggers on entry bar while `ema20` checks `j > ie`.

## 7. ALPHA Lab (`alpha/daily_picker.py`, `alpha/research_lab.py`, `alpha/build_analogues.py`)
- **Adaptive regime parity:** `daily_picker.py:68-131` matches `scripts/regime_engine.js:22-109` identically.
- **Cost parity:** `alpha/costs.py` matches `scripts/lab_costs.js` to ≤₹0.01 (`test_lab_costs_parity.py` verified).
- **Defects `[RESEARCH DECISION / OPEN]`:**
  - `daily_picker.py:1395-1413`: `is_stale` (`age > 5d`) pauses `three_patti` only — `tech_picks`/`emerging` still emit.
  - `daily_picker.py:554-592`: `history_30d` uses today's `liq_pool` (look-ahead) and omits `med_vol20`/`med_ret5`/`med_ret21`.
  - `daily_picker.py:268-271`: `arr.clear()` wipes split/bonus stocks for 65+ sessions instead of adjusting.
  - `daily_picker.py:692`: `failed_bo`, `Invalidated`, `Extended`, and jump stocks remain eligible for `fundamental_alpha.picks`.
  - `daily_picker.py:732-734`: `max(cl * 0.91, ...)` caps stop distance at 9%.
  - **Rule divergence across `research_lab.py` vs `build_analogues.py` vs `daily_picker.py`:** `52WH_BREAKOUT` (`0.98` no CLV vs `0.99` `clv>=0.55`), `RETEST` (`pcl>ppiv20` no CLV vs `pcl>=ppiv20` `clv>=0.45`), `PULLBACK20` (`>15% + pcl>psma20` vs `>12%`), `EARLY_LEADER` (regime-gated vs ungated), `FAILED_BD_REVERSAL` (absent from `daily_picker.py`).

## 8. Execution, Entry Monitor, Lab Brain, Edge/Trade Lab & Portfolio Sim
- `[FIXED]` `trade_lab.js:193` phantom +3R winner on retest gap-down below stop (`FIX-15`).
- `[FIXED]` `portfolio_sim_engine.js:160` untimestamped plan overwriting timestamped plan (`FIX-18`).
- `[FIXED]` `entry_monitor.js:32-38` 2026/2027 holiday calendar (`FIX-03`).
- `[FIXED]` `entry_monitor.js:2024` + `portfolio_desk.js:828` simulated vs raw Swing open count clarity (`FIX-17`).
- `[OPEN]` `entry_monitor.js:1581-1612` immediate-fill bypass skips `publishedSessionDate`/`isTradingDay`/`open <= initStop` and fills `LIVE_TRIGGER`; `1243,1273` pins `nseTradingDaysBetween` at `1` so pending orders never expire; `1672-1712` exit loop mixes delayed `curPx` with EOD `sma20` and omits `eod.high` from `peakPx`; `583-591` accepts `close >= pivot * 0.995` as `ENTERED_EOD`.
- `[OPEN]` `lab_brain.js:506` & `entry_monitor.js:1382,2052` omit `'FAILED_BD_REVERSAL'` from `isRejectedLane` (listed in `lab_brain.js:251`); missing `turnCr` defaults to ₹10 cr (`12 bps` slip instead of `25 bps`).
- `[OPEN]` `ui/views/screener.js:224` includes `EARLY_LEADER` (research-only) inside `'Breakout ready'`, and `124-125` overwrites `scan.json` RS scale with `daily_picks.json` `rs_pct`.
- `[OPEN]` `portfolio_sim_engine.js` mixes `entry_cost` and `MTM` across exposure/sector/stress checks; `edge_bt.js` uses flat 50 bps RT instead of `lab_costs.js`; `smart_money.js` `openBlocks` searches forward vs backward in `allBlocks`.

## 9. Cross-Repository Metric Divergence Summary
| Metric | Variants in Repo |
|---|---|
| ATR(14) | SMA (6 files), Wilder bar-0 (`intraday_engine.js`), Wilder `TR[1]` (`intelligence_engine.js`), exp bar-0 RMA (`swing_lab_engine.js`, `market-lab/lab/swing.py`) |
| RVOL | Prior-20D excl today (`indicators.js`/`aplus`/`daily_picker.py`), prior-50D excl today (`swing_lab_engine.js`), 50D incl today (`scan_engine.js`), 9D incl today rounded (`three_bo.cjs`), prior-9D excl today unrounded (`three_patti.py`) |
| Max Chase | `3.0%` (`aplus`/`lab_costs`/`lab_brain`/`entry_monitor`), `3.5%` (`smart_radar`/`breakout_ready`), `4.0%` (`daily_picker` Breakout lifecycle), `5.0%` (`indicators`/`daily_radar`/`trade_lab`) |
| Red-Flag Gate | `CRITICAL\|HIGH\|ELEVATED` (`aplus` `[FIXED]`, `smart_radar`), `CRITICAL\|ELEVATED` (`genesis_2x`); emitted set is `CRITICAL\|ELEVATED\|WATCH\|CLEAN` |
| Delivery Costs | `lab_costs.js` == `alpha/costs.py` (exact ≤₹0.01); `market-lab/lab/swing.py` `[FIXED]` DP double-GST; `trade_planner`/`edge_bt`/`three_bo`/`daily_radar`/`swing_engine` diverge |
| Market Regime | 6+ distinct classifiers across the repo (`regime_engine`/`daily_picker` is canonical primary) |
