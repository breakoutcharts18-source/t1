# T1 Screener Rule-Level Parity Report

**Branch:** `engineering/production-reliability`  
**Audit Date:** 2027-01-02  
**Scope:** Exact executable rule-level comparison across all 7 T1 screener/execution families plus verification of `9994325` (`FIX-01`..`FIX-25`) and V2 bug fixes.  
**Policy:** No strategy thresholds or approved trading definitions were changed without documenting impact and requiring owner approval.

**Classification Legend:**
- `CONFIRMED_BUG` — Unambiguous implementation defect (dead branch, wrong formula, look-ahead, pinned loop, calendar omission, stale rule text, NaN/Infinity).
- `PARITY_DRIFT` — Unintended divergence between frontend JS, backend Python, paper-trading, and research code.
- `DELIBERATE_DIFF` — Intentional/documented design difference between strategies or scopes.
- `NEEDS_OWNER_APPROVAL` — Any unification that changes thresholds, eligibility, ranking, or trade entries/exits.

---

## 1. 3BO vs Three Patti

**Files:** `scripts/three_bo.cjs`, `scripts/three_bo_view.js`, `alpha/three_patti.py`, `alpha/daily_picker.py:981-990`, `scripts/alpha_view.js:174-207`, `scripts/smart_radar.js:724-728`.

| Rule / Metric | `scripts/three_bo.cjs` | `alpha/three_patti.py` | Classification |
|---|---|---|---|
| Valid history window | `i >= 199` (200 contiguous valid bars), `v>0`, `l>0`, `h>=max(o,c)`, `l<=min(o,c)` (`10-14,172`) | Validates only `rows[-200:]` for `_valid`; `scan_market` checks continuity up to 520 bars (`93,175-177`) | `PARITY_DRIFT` |
| Indicator slice | Computed on contiguous slice `start..k` (`180`) | Computed on full `rows` (`98-99`) | `PARITY_DRIFT` |
| Rally gain / cap eps | `gain <= 5 + 1e-8`, `close/rally.close > 1.02 + 1e-10` (`20,26`) | `gain <= 5.0`, `close/rally.close > 1.02` (no eps) (`69,76`) | `PARITY_DRIFT` |
| Pause containment / range | Close containment; range uses **intraday wicks** `100*(max(h)/min(l)-1)` (`27,33`) | Close containment; range uses **intraday wicks** `100*(max(h)/min(l)-1)` (`78-79,86`) | Exact match (prior map doc corrected) |
| **9D volume ratio** | **Includes current bar `i`**, rounds to **1 dp** (`Math.round(90*v[i]/sum)/10 > 1.5`; `1.549 → 1.5` fails/passes boundary differently) (`83-87`) | **Excludes current bar** (`rows[-10:-1]`), compares **unrounded** `<= 1.5` (`100-101,111`) | `PARITY_DRIFT` + `NEEDS_OWNER_APPROVAL` |
| **RSI(14) >= 55 rounding** | Wilder RSI, JS `Math.round` (half-up: `54.5 → 55` **PASS**) (`47-56,87`) | Wilder RSI, Python `round` (half-to-even: `54.5 → 54` **FAIL**) (`29-42,110`) | `PARITY_DRIFT` + `NEEDS_OWNER_APPROVAL` |
| Weekly pivot | Strict `week(date)-1` UTC epoch bucket; `null` if prior week empty (`58-74`) | ISO `(year,week)`, takes `completed[-1]` even if >1 calendar week old (`44-60,102-106`) | `PARITY_DRIFT` |
| **Pro gates** | Unrounded `multiple + 1e-10 >= 1.5 && range <= 6 + 1e-10` (`99-102`) | Pre-rounds `rally_volume_multiple` & `pause_range_pct` to 2 dp before check (`84,86,156-158`) | `PARITY_DRIFT` + `NEEDS_OWNER_APPROVAL` |
| **RS rank input** | `i >= 252`, 1..99 average-tie rank (`104-113,175-179`) | Receives `daily_picker.py:986` `rs_pct` (`n>=65`, missing `ret126`/`ret252` filled with `ret63`, 0..100, no tie averaging) | `PARITY_DRIFT` + `NEEDS_OWNER_APPROVAL` |
| Backtest survivorship | `active.filter(last === latest)` filters universe by survival to `latest` (`152-153`) | No backtest; `limit=30` (`164,199`) + SMC/Stage2 enrichment | `CONFIRMED_BUG` (JS backtest) / `DELIBERATE_DIFF` (`limit=30`) |
| UI consumers | `three_bo_view.js:9` *(fixed in V2 to prefer `snap?.version`)*; `alpha_view.js:177-180` shows `Live >= Pivot` with no max-chase cap; `smart_radar.js:727` intersects `scan.json` | — | `PARITY_DRIFT` (Alpha vs Radar row counts) |

---

## 2. Swing Lab & Paper Pipeline

**Files:** `scripts/swing_lab_engine.js`, `scripts/swing_engine.js`, `scripts/swing_board.js`, `local-companion/market-lab/lab/{swing.py,swing_live.py,swing_pf.py}`, `scripts/paper/{books.mjs,triggers.mjs,screens.mjs}`.

| Area | JS / Production (`swing_lab_engine.js`) | Local Companion Python (`swing.py` / `swing_live.py` / `swing_pf.py`) | Classification & Status |
|---|---|---|---|
| VCP contraction box | `10D range < 3.5×ATR && <= 10%`, `clv >= 0.55`, `c <= hh10*1.05`, `sma200Rising===1`, `c >= 0.92*hh252`, `v > 1.3*vavg50` (`397-400`) | `swing.py:194-200`: docstring says `1.8 ATR`, code runs **`3.6*ATR`**; no 10% cap, CLV, +5% cap, or `sma200Rising`. `swing_live.py:49,55-62`: omits `r/trig <= 0.12` guard | `PARITY_DRIFT` + `NEEDS_OWNER_APPROVAL` (`entry_monitor.js:324` stale docstring **fixed in V2**) |
| Post-entry anomaly handling | Causal pre-entry jump check only (`491-505`), `maxRiskPct=12%`, `maxChasePct=3.0%` | `swing.py:274,277-278`: `r/e<=0.25`, no chase cap, drops trades using **future** `bad[ie:j+1]` (**look-ahead!**), drops `v==0` rows before rolling indicators | `CONFIRMED_BUG` (Python look-ahead) |
| Exit timing (`mr5`/`ema20`/`trail3`) | Queues `pendingExit` for **next open**; `trail3` uses intraday `h[j]` (`431-466`) | `swing.py:238-246`: same-bar `c[j]` exit; `trail3` close-only peak | `PARITY_DRIFT` + `NEEDS_OWNER_APPROVAL` |
| `beAtR` cost constant | Uses global ₹50 cr `COST` (~0.33%) instead of trade's `cost1Frac` (`463`) | Flat `notional=100k`, flat `slip=10 bps RT` (`FIX-25` removed DP double-GST) | `PARITY_DRIFT` |
| Same-day exit settlement | `p.d_out < d` (`655`) leaves `d_out === lastDate` exits inside `openPositions` | `swing_pf.py:35` same issue | `CONFIRMED_BUG` (propagates into `paper/books.mjs`) — deferred pending snapshot schema/test review |
| Flat-bar `hammer` | Was matching `o=h=l=c` (`339`) | `swing.py:67` same | `CONFIRMED_BUG` (**JS fixed in V2**; Python pending) |
| Reconciliation check | Tautological `Math.abs((cash+mtm)-eq) > 1e-6` (`739`) | — | `CONFIRMED_BUG` (**fixed in V2** to finite check) |
| Portfolio sim / regime | Fail-closed when Nifty regime missing (`680`); 0.75% risk / 3-per-sector cap; `rs63/max(4,risk)` | `swing_pf.py`: charges entry only, defaults missing Nifty to `True`, equal-weight `val/k`, `days/365.25` | `PARITY_DRIFT` |
| History-length cap & IS/OOS | 350-symbol cap sorted by history length (age bias, `991`); no purge/embargo (`1002`) | — | `CONFIRMED_BUG` + `NEEDS_OWNER_APPROVAL` |
| `sma200Rising` default | Defaults to `1` when `<220` bars (`331`) | Omitted | `CONFIRMED_BUG` |
| `swing_engine.js` calendar | `2026-11-08` Muhurat short session in `special` (pinned by `test_swing.cjs:11-12`); `wd !== 5` drops holiday-week Thu-ending weeks (`35`) | `intraday_engine.js` treats `2026-11-08` as non-regular | `CONFIRMED_BUG` / `PARITY_DRIFT` |
| `swing_board.js` costs | Uses `BC.calcIndianCharges` (omits DP ₹15.93, brokerage, slippage) | — | `PARITY_DRIFT` |
| `paper/triggers.mjs` | Passes `'forming'` for `swing.signals` so `entry_monitor.js` runs quote/chase gate instead of short-circuiting to `ENTERED_NEW` | — | `DELIBERATE_DIFF` (documented; anchor `row.trigger` for `signals` vs `hh10` still flagged) |

---

## 3. Alpha Lab

**Files:** `alpha/daily_picker.py`, `alpha/research_lab.py`, `alpha/build_analogues.py`, `alpha/costs.py`, `scripts/alpha_view.js`.

- **Exact Parity Confirmed:** `classify_adaptive_regime()` (`daily_picker.py:68-131` vs `scripts/regime_engine.js:22-109`) and `alpha/costs.py` vs `scripts/lab_costs.js`.
- **Bugs & Drifts (Research files NOT modified — isolated for research agent / owner approval):**
  - `daily_picker.py:255-272`: `arr.clear()` wipes full symbol history on corporate action / `>8%` `prev_close` jump / `>35%` close jump (`CONFIRMED_BUG`).
  - `daily_picker.py:548-592`: `history_30d` uses today's `liq_pool` (**look-ahead/survivorship**) and omits `med_vol20`/`med_ret5`/`med_ret21` (`CONFIRMED_BUG`).
  - `daily_picker.py:692,1078-1145`: `sym_tech_map` populated before excluding `Failed`/`Invalidated`/`Extended`/gap names, letting them leak into `fundamental_alpha.picks` (`CONFIRMED_BUG`).
  - `daily_picker.py:1395-1413`: `is_stale` (`age_days > 5`) pauses `three_patti` but still emits `tech_picks`, `emerging_picks`, `breakout_ready`, `high_confluence`, `fundamental_alpha` (`CONFIRMED_BUG`).
  - `daily_picker.py:423,462,671,1082`: `rvol = 0.0` on zero denominator; flat bars get `clv = 0.5`; `sma200 is None` skips `Invalidated`; no split guard against unadjusted XBRL shares (`CONFIRMED_BUG`).
  - `daily_picker.py:675,904,927`: 3 different extension caps in one file (`4.0%` lifecycle, `3.5%` `near_pivot`, `3.0%` `entry_permission`) (`PARITY_DRIFT`).
  - `daily_picker.py:732-734`: `9%` stop distance cap (`DELIBERATE_DIFF` / `NEEDS_OWNER_APPROVAL`).
  - **Setup rule drift (`research_lab.py` vs `build_analogues.py` vs `daily_picker.py`):**

| Setup | `research_lab.py` | `build_analogues.py` | `daily_picker.py` |
|---|---|---|---|
| `52WH_BREAKOUT` | `cl>=0.98*hi252, pcl<0.98*hi252, rvol>=1.2`, no CLV | Same | `cl>=0.99*hi252, pcl<0.985*hi252, rvol>=1.2, clv>=0.55` |
| `RETEST` | `pcl>ppiv20`, no CLV | Same | `pcl>=prev_piv20, clv>=0.45` |
| `PULLBACK20` | `ret63>0.15 && pcl>psma20` | `ret63>0.12`, no `pcl>psma20` | `ret63>12.0`, no `pcl>psma20` |
| `EARLY_LEADER` | Regime-gated (`Weak`/`Mixed`/`EarlyRecovery`) | Ungated | Ungated |
| `FAILED_BD_REVERSAL` | Present | Present | **Absent** |
| Flat bar `h<=l` | Excluded | Included | Included (`clv=0.5`) |
| Jump/gap | `>40%` or `>10` sess | Same | `>25%` (10D) or `gap>5` |

---

## 4. VCP Variant Matrix

| Implementation | Trend / Near-High | Contraction Formula | Range Cap | Volume Rule | Extra Gates |
|---|---|---|---|---|---|
| `indicators.js:77-83` | `c>s50>s200`, `near>=-15%` | 3×10D strict `r1>r2>r3`, `(hh/ll-1)*100` | `<= 8%` | `vol5/prior50 <= 0.65` | None (`radar_view` adds `rs>=80`) |
| `daily_radar.js:89,114-122` | `c>s50>s200`, `c>=0.85*hi252` | 3×10D strict, `(hh/ll-1)*100` | `<= 8%` | `vol5/prior50 <= 0.65` | `rs>=80, gap<0, c>=30, turn>=2` |
| `scan_engine.js:22-24` | `c>s50`, `s50>=s200`, `near>=-30%` | 3×10D `(hh-ll)/hh*100`, `<=0.9×` | `<= 8%` | None | `rs>=70` |
| `aplus_screener.js:176-220` | Base-only (`30+` bars) | 2–4 seg `<=0.92×` OR 3×10D `(hh-ll)/hh*100` | `<= 11%` / `8.5%` | Scored separately | `baseDuration>=15` |
| `smart_radar.js:283,454` | `c>s50>s200` | `vcp \|\| tight \|\| contraction \|\| swing.three \|\| dry` | None if `dry` | Any `dry` passes | `!failed && !extended` (very loose) |
| `swing_lab_engine.js:397-400` | `c>s200, s50>s200, ema20>s50, rising200` | 10D box `< 3.5×ATR` (RMA14) | `<= 10%` | `v > 1.3×vavg50` | `clv>=0.55, <=hh10*1.05` |
| `market-lab/lab/swing.py:194-200` | Same minus `rising200` | `< 3.6×ATR` (docstring says `1.8 ATR`) | None | `v > 1.3×vavg50` | No CLV / `+5%` cap |
| `daily_picker.py:651` | `c>s50>s200, rising200, c>=0.85*hi252` | 3×10D strict, `(hh/ll-1)*100` | `<= 8%` | `vol5/prior50 <= 0.70` | No RS gate |
| `research_centre_engine.js:304-310` | `c>s50` | 15D `(hi15/lo15-1) <= 0.14` | `<= 14%` | `rvol>=1.3` | `c>=p20 && prevC<prior20` |

*Unifying or renaming VCP variants requires `NEEDS_OWNER_APPROVAL`.*

---

## 5. A+, Smart Radar, Screener UI & Indicators

- **`scripts/aplus_screener.js`:**
  - `949-960`: **`EXTENDED >18% SMA50` checked before `CONFIRMED BREAKOUT` — FIXED in V2.**
  - `FIX-14`: negative OBV peak fix & `ELEVATED` red-flag parity (behavioral delta noted: direct `evaluateStock` callers now deduct −12 pts & gate `ELEVATED`, matching `red_flags.js:164` and `evaluateUniverse:1182`).
  - Open: `939` marks non-breakout `close < pivot && close < s50` as `'FAILED'`; dead label mismatches at `315,321,341,348,518,521`; `evaluateUniverse:1198` drops `bars`/`benchBars` (disabling RS-line breakout sub-metrics); `research_hub.js:1350` omits `redFlags`/`scanRow`.
- **`scripts/smart_radar.js`:** Mixes `rvol50` (incl. today) vs `rvol20` (excl. today); `3.5%` chase cap vs `3.0%`; `canslim` `15%` vs `25%`; Radar `aplus` includes `EARLY WATCH` by default; UI label `"Max distance to 20D low"` checks `estRiskPct`. (`PARITY_DRIFT` — `NEEDS_OWNER_APPROVAL` to change.)
- **`ui/views/screener.js`:** `116-133` overwrites `scan.json` RS (1..99, `n>=253`, avg-tie) with `daily_picks.json` `rs_pct` (0..100, `n>=65`, `ret63`-filled); `224` places `EARLY_LEADER` in `Breakout ready`.
- **`scripts/scan_engine.js` & `daily_radar.js`:** `rvol50` includes today; `recentHigh` is 19 bars; `s200prev` is 21 bars ago; `daily_radar.js:145` lacks `h > l` circuit-lock guard & uses flat `0.40%` fee.

---

## 6. Entry Monitor & Lab Brain

- **Fixed in V2 (`engineering/production-reliability`):**
  - `entry_monitor.js:39,50,119,483-490`: recognizes `2026-02-01` Sunday Budget regular session (`NSE_SPECIAL_REGULAR`).
  - `entry_monitor.js:326`: `SWING_VCP_ENTRY_RULE` docstring updated `3.6×ATR` → `3.5×ATR`.
  - `entry_monitor.js:1259,1276`: fixed pinned pending-order expiry on locked/untradable first bars (`latestSeen`) + passed `opts.holidays`.
  - `entry_monitor.js:1387` & `lab_brain.js:506`: added `'FAILED_BD_REVERSAL'` to rejected lanes (matching `lab_brain.js:251`).
  - `entry_monitor.js:1684,1703`: exit loop includes `eod.high` in `peakPx` (when `eod.date >= entryDate`) and validates `(!inv.date || inv.date >= pos.entryDate)`.
- **Open (needs care/owner sign-off):**
  - `entry_monitor.js:1581-1624`: immediate-fill bypass (skips `pubDate`, `isTradingDay`, `openPx <= initStop`, fills `LIVE_TRIGGER`) — `CONFIRMED_BUG`.
  - `entry_monitor.js:583-591`: `close >= pivot * 0.995` accepted as `ENTERED_EOD` — `NEEDS_OWNER_APPROVAL`.
  - `entry_monitor.js:1706`: mixes delayed `curPx` with EOD `sma20`; `1717` & `lab_brain.js:1088,1500` & `lab_costs.js:393` default missing `turnCr` to `₹10 cr` (`12 bps` slip vs `25 bps`).
  - `lab_brain.js:468,1260`: rounds `extAbovePivotPct` to 1 dp before `> 3.0`; `958-964` mixes entry cost vs MTM; `1049-1050` compares RS percentile vs `rs63` pp on tie.

---

## 7. Portfolio Simulation & Trade Math

- **Fixed in V2:**
  - `trade_planner_engine.js:240,250`: reads `portfolioSuitability?.portfolioSuitability ?? portfolioSuitability?.status` (previously dead check).
  - `portfolio_sim_engine.js:87`: `else if (!(finite(stop) && stop > 0))` distinguishes breached stops from missing stops.
- **Open (`PARITY_DRIFT` / `CONFIRMED_BUG`):**
  - `portfolio_sim_engine.js:74-120,345-347,496,641`: mixes `entry_cost` vs MTM; pre-rounds sector % before rupee cap; flat `0.23%`/`0.34%` fees.
  - `trade_planner_engine.js:51-53,133,173`: integer-₹ STT/stamp, adds `IPFT` `0.2 bps`, flat `15 bps/side` slip.
  - `upgrade_core.js:163-174` (`calcIndianCharges`): omits DP ₹15.93, brokerage, slippage.
  - `edge_bt.js`: flat `50 bps RT`, no chase cap, skips entry-bar gap/target while checking stop.
  - `trade_lab.js`: flat `0.30%` fee, no `h > l` or `v > 0` guard (`FIX-15` fixed entry-bar gap-down below stop).
  - `smart_money.js:81-89` vs `124-131`: `openBlocks` scans forward vs `allBlocks` backward.

---

## 8. Cross-Repo Metric Divergence Quick Reference

| Metric | Implementations & Differences |
|---|---|
| **ATR(14)** | SMA (`aplus_screener`, `trade_lab`, `trade_planner`, `daily_picker`, `research_lab`) · bar-0 RMA (`swing_lab_engine`, `swing.py`) · Wilder (`intraday_engine`, `three_bo`/`three_patti`) |
| **RVOL** | Prior-20D excl today (`indicators`, `aplus`, `daily_picker`, `edge_bt`) · prior-50D excl today (`swing_lab`, `swing.py`) · 50D incl today (`scan_engine`, `smart_radar`) · 9D incl today 1dp (`three_bo.cjs`) · prior-9D excl today (`three_patti.py`) |
| **Max Chase** | `3.0%` (`aplus`, `lab_costs`, `lab_brain`, `entry_monitor`, `swing_board`, `daily_picker` perm) · `3.5%` (`smart_radar`, `daily_picker` near) · `4.0%` (`daily_picker` lifecycle) · `5.0%` (`indicators`, `daily_radar`, `trade_lab` vs close, `swing_lab` vcp) · uncapped (`edge_bt`) |
| **RS Scale** | 1..99 avg-tie `n>=253` (`indicators`, `three_bo`) · 0..100 no-tie `ret63`-fill `n>=65` (`daily_picker` → `three_patti`) · 0..1 SQL `percent_rank` (`research_lab`) · `roc63 - mkt_roc63` pp (`swing_lab`, `swing.py`) |
| **Delivery Costs** | `lab_costs.js` == `alpha/costs.py` == `swing.py` (excl. flat slip/notional) · `trade_planner` (+IPFT, ₹-rounded) · `calcIndianCharges` (no DP/brok/slip) · `edge_bt` (50 bps) · `daily_radar`/`three_bo` (40 bps) · `trade_lab`/`swing_engine.replay` (30 bps) |

## 9. Decisions Requiring Owner Approval

1. Canonical **3BO / Three Patti** rules (9D volume excl/incl today, RSI rounding half-up vs half-even, Pro pre-rounding, RS scale).
2. Canonical **VCP** definitions vs renaming loose/variant presets.
3. Canonical **RVOL** (prior-20D excl today), **max chase cap** (`3.0%`), **missing turnover slippage** (`25 bps`), and **delivery cost engine** (`lab_costs.js`).
4. Fixing `daily_picker.py` (`history_30d` PIT pool, `is_stale` suppression, `arr.clear()`, `fundamental_alpha` leak) and `swing.py:277` look-ahead in coordination with the local research agent.
5. `entry_monitor.js:583-591` (`0.995` pivot slack), `entry_monitor.js:1581-1624` immediate-fill bypass, and `swing_lab_engine.js:655` (`d_out === lastDate` settlement).
6. Whether `buildLabBooks().swing` should display filtered `portFiltered.openPositions` everywhere instead of raw `openTrades` (`stats`/`capacitySnapshot`/`combined.open`).
