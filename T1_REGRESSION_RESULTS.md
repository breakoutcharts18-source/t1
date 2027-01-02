# T1 Regression Results

**Branch:** `engineering/production-reliability`  
**Environment:** Remote Linux VM (Node `v22.23.5`, Python `3.12.16`, `python3-pil` + `fonts-dejavu-core` installed for PNG chart rendering)  
**Test Policy:** Zero alerts sent to production Telegram; zero mutations to `main`, `paper-data`, `live-data`, or `intraday-data`.

---

## 1. New Regression Tests Added

| Test File | Result | Coverage |
|---|---|---|
| `scripts/test_production_reliability.cjs` | **PASS (16/16 groups)** | `swing_engine.js` 2027 calendar; `entry_monitor.js` 2026/2027 holidays & `filteredOpenCount`; `nse_diag.js` v5.0 + legacy MCP + invalid status rejection; `intraday_feed.cjs` `combine()` freshness precedence & non-regressing same-source merge; `yahoo_quotes.js` `previousClose` priority; `worker.js` zero `chartPreviousClose` guard; `sw.js` cache poisoning & dynamic prefixes; `indicators.js` zero-vol `NaN` guard; `market_health_engine.js` stale benchmark flag & confidence downgrade; `aplus_screener.js` `ELEVATED` red-flag gating; `trade_lab.js` retest gap-down fill; `portfolio_sim_engine.js` plan tie-break; `nse_isin_universe_history.cjs` / `nse_symbol_history.cjs` calendar date validation; `market_lab_data.js` placeholder/duplicate cleanup; `research_hub.js`, `live_overlay.js`, `eod-auto-sync.yml`, `paper/run.mjs`, `paper/source.mjs` invariants; `insights.js` 2027 `calendarGap` |
| `scripts/test_production_reliability.py` | **PASS (6/6)** | `bhavcopy_fallback.py` isolated ex-date mismatch allowance + systemic tampering rejection + 2027 calendar; `production_data_audit.py` stale `live-quotes.json` / `intraday.json` detection; `nse_ingest.py` explicit retirement `RuntimeError`; `market-lab/lab/swing.py` no double GST on DP; `market-lab/app.py` `previousClose` preference |
| Inline mock failover test (`scripts/paper/source.mjs`) | **PASS** | Verifies `query2` HTTP 429 → `query1` failover, returning quote price `101` with sanitized log `Trigger quote batches: ok=1/1 failed=0 quotes=1/1` |

## 2. Existing Test Suites Executed

### Syntax & Bundle Checks
- `node --check` on all 22 modified JS/MJS/CJS files: **PASS**
- `python3 -m py_compile` on all 5 modified Python files: **PASS**
- `python3 scripts/test_build_app.py`: **PASS** (`eod` `buildVersion: cc6fb896f9`, `personal` `buildVersion: 831e9204c9`)
- `node scripts/build_app.mjs /tmp/t1-rel-site --mode eod`: **PASS**

### Telegram, Paper & Intraday
- `node --test scripts/test_paper.mjs`: **33/33 PASS** (31 pass / 2 fail prior to installing `python3-pil`; 33/33 PASS with Pillow + `DejaVuSans.ttf`, verifying real PNG albums and daily BUY/SELL candlestick charts)
- `node scripts/paper/run.mjs --probe` (read-only against live Pages): **PASS** (`Published dates 2027-01-01 2027-01-01 2027-01-01`, `Validation { swing: 'Filtered simulation', alpha: 'Next-open simulation' }`)
- `node --test scripts/test_intraday.cjs`: **16/16 PASS** (test #10 updated to preserve Yahoo priority on equal timestamps while blocking stale Yahoo from overwriting fresher Groww bars — see `FIX-05`)
- `node scripts/test_intraday_workflow.cjs`: **1/1 PASS**

### Core Terminal, Sync, Screener, Risk & Validation Suites
| Suite | Result |
|---|---|
| `scripts/test_sw_cache.cjs` | PASS |
| `scripts/test_swing.cjs` | PASS |
| `scripts/test_entry_monitor.cjs` | PASS |
| `scripts/test_risk_blocking.cjs` | PASS (13/13 scenarios) |
| `scripts/test_lab_brain.cjs` | PASS |
| `scripts/test_live_overlay.cjs` | PASS |
| `scripts/test_yahoo_quotes.cjs` | PASS |
| `scripts/test_market_live_quotes.cjs` | PASS |
| `scripts/test_eod_client_sync_level.cjs` | PASS |
| `scripts/test_eod_adjustment_guard.cjs` | PASS |
| `scripts/test_market_health_engine.cjs` | PASS |
| `scripts/test_nse_isin_universe_history.cjs` | PASS |
| `scripts/test_nse_symbol_history.cjs` | PASS |
| `scripts/test_trade_lab.cjs` | PASS |
| `scripts/test_trade_lab_audit.cjs` | PASS |
| `scripts/test_platform_edge.cjs` | PASS (Priority 1–4 engines) |
| `scripts/test_tasks_05_11.cjs` | PASS |
| `scripts/test_upgrade.cjs` | PASS |
| `scripts/test_terminal_polish.cjs` | PASS |
| `scripts/test_three_bo.cjs` | PASS |
| `scripts/test_scan_engine.cjs` | PASS |
| `scripts/test_swing_lab.cjs` | PASS (23 strategies) |
| `scripts/test_swing_board.cjs` | PASS (7/7) |
| `scripts/test_watchlist.cjs` | PASS |
| `scripts/test_alpha_refresh.cjs` | PASS (3/3) |
| `scripts/test_swing_refresh.cjs` | PASS (1/1) |
| `validation/test_build.cjs` | PASS |
| `validation/test_prices.cjs` | PASS |
| `validation/test_performance.cjs` | PASS |
| `scripts/test_nse_health.py` | PASS (8/8) |
| `scripts/test_production_data_audit.py` | PASS (2/2) |
| `scripts/test_fetch_live_yahoo.py` | PASS (11/11) |
| `scripts/test_lab_costs_parity.py` | PASS (6/6, ≤₹0.01) |
| `alpha/test_three_patti.py` | PASS |
| `alpha/test_daily_picker.py` | PASS (10/10) |
| `scripts/test_adjust_eod.py` | PASS (19/19) |
| `scripts/test_prepare_eod.py` | PASS (3/3) |
| `scripts/test_prepare_eod_picker_bridge.py` | PASS (3/3) |

## 3. Skipped / Environment-Limited Checks
- `alpha/test_data_health.py`: **Skipped** (`ModuleNotFoundError: No module named 'duckdb'` — dependency not installed in base VM Python).
- `scripts/audit_production_html.py /tmp/t1-rel-site/index.html`: **Requires CI data artifacts** (`data/live-fundamentals.json` generated during `nse-pages.yml` build).
- `scripts/e2e_smoke.py` / `scripts/test_paper_ui.py`: **Not run locally** (require Playwright Chromium + full CI `_site` artifacts; live deployed site was audited separately via the browser subagent).
