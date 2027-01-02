# T1 Monday Market-Session Verification Programme — January 4, 2027

**Target Session:** Monday, `2027-01-04` (NSE Cash Equity Regular Session, `09:15–15:30 IST` / `03:45–10:00 UTC`)  
**Pre-session Verified Baseline (Sat `2027-01-02`):**
- `eod/radar.json`: `latest = 2027-01-01`, `version = 32661ccddcef3751a546b9d8`, `count = 1863`, `eligibleCount = 1706`
- `eod/intraday-levels.json`: **already ready for `2027-01-04`** (`prev: 2027-01-01`, `month: 2026-12`, `week: ['2026-12-28', '2027-01-01']`, `rows: 1700`)
- `eod/swinglab.json`: `lastDate = 2027-01-01`, `signals = 3`, `forming = 45`, `simOpenCount = 9`
- `data/daily_picks.json`: `session_date = 2027-01-01`, `data_status = FRESH`, `high_confluence = 3`, `technical_alpha = 5`
- Existing Worker `6432b567`: `HTTP 200` daily OHLCV — **untouched**
- Telegram operational smoke test: **already delivered (`messageId = 5858`)** — do **not** re-send `op_test=true`

---

## Time-Slotted Verification Checklist (All Times IST / UTC)

### 1. Pre-Open Readiness (`08:45–09:10 IST` / `03:15–03:40 UTC`)
- Confirm `t1-cron-dispatch` `/status` returns `ok: true`, `version: "v5.5"`, `enabled: true`, `dryRun: false`, `tokenConfigured: true`, `tradingDayToday: true`, `separateFromDailyWorker: "6432b567 untouched"`.
- Confirm `DISPATCH_ENABLED` is `"true"` and Cron Triggers `*/5 3-10 * * 1-5` + `*/30 10-18 * * 1-5` are active.
- Check GitHub Actions `main` has zero stuck queued runs.

### 2. Market Open & First Tick (`09:15–09:45 IST` / `03:45–04:15 UTC`)
- **Pass criteria:**
  - `live-quotes.yml` dispatches at `09:15 IST`, completes in `< 90 s`, updates `live-data/live-quotes.json` to `sessionDate = "2027-01-04"`, `updatedCount >= 1800`, `failedBatches <= 2`.
  - `intraday.yml` dispatches every **5 min** (`09:20, 09:25, 09:30...`), updates `intraday-data/intraday.json` to `date = "2027-01-04"`, covers **`>= 170 / 175`** eligible F&O stocks (49 held out by corp-action guard — expected).
  - **Measure live Yahoo NSE upstream lag:** compare `fetchedAt` vs median `regularMarketTime` across `n >= 1,800` quotes (`p50 <= 120 s` confirms near-live delayed; `p50 > 600 s` updates SLA honesty!).
  - **Measure live GitHub dispatch → start queue lag:** record `startedAt - createdAt` for first 6 ticks (`p90 <= 120 s`).

### 3. Mid-Morning Stability & Burst Check (`10:30–11:30 IST` / `05:00–06:00 UTC`)
- Run:
  ```bash
  node scripts/monday_live_verify.mjs --out evidence/monday_2027_01_04_scorecard.json
  ```
- Inspect latest `t1-ops-dashboard-<run_id>` artifact from `ops-monitor.yml` (`09:45 IST` run):
  - `MARKET_CLOSED` = `OPEN`
  - `STALE_DATA` = `OK`
  - `SCHEDULER_FAILURE` = `OK`
  - `INCOMPLETE_SCREENING` = `PARTIAL_CORP_ACTION` *(expected 49 F&O corp-action exclusions)* or `OK`
  - `ALERT_DELIVERY_FAILURE` = `OK` (`unknown = 0`, `rejected = 0`)
- Confirm any fired `bull` / `bear` / `wave` alerts or `ALPHA`/`Swing` triggers arrive **once** in the designated public channel (zero duplicates, zero private qty/balance/P&L, PNG chart attached on intraday matches).
- Check `intraday.yml` logs for `Yahoo Finance` vs `Groww delayed` vs `NSE Charting` mix (verify whether Yahoo batch works live or falls back cleanly to Groww).

### 4. Close & EOD Publication (`15:30–19:30 IST` / `10:00–14:00 UTC`)
- Verify `eod-auto-sync.yml` detects and publishes `2027-01-04` (`radar.json`, `swinglab.json`, `daily_picks.json`, `intraday-levels.json` for `2027-01-05`).
- Verify `paper.yml` advances `Swing` & `ALPHA` ledgers cleanly on `2027-01-04` close, delivers any confirmed `BUY`/`SELL` with **1D candlestick PNG** (even if an earlier text `TRIGGER` was `'unknown'`).
- Confirm `ops-monitor.yml` (`15:45 IST` & `19:00 IST`) transitions `MARKET_CLOSED` to `MARKET_CLOSED` (`Post-close`) cleanly without raising false `STALE_DATA` alarms!

---

## Stop / Rollback Triggers
- **Alert spam or duplicate messages:** Set Cloudflare `DISPATCH_ENABLED = "false"` immediately (instant halt across all workflows).
- **Repeated 401/403 from GitHub PAT:** Check `INCIDENT_WEBHOOK_URL` / Cloudflare Logs → rotate `GH_DISPATCH_TOKEN` (fine-grained `Actions: Read and write` on `t1` only).
- **Telegram `unknown > 0` warning in `paper.yml`:** Do **not** blindly resend — inspect private paper status in `https://breakoutcharts18-source.github.io/t1/paper/` first.
- **Website regression:** Revert merge commit on `main` (PR #102 merge: `d839f0763cc8e28fa37920b89278193340352c33`; PR #101 merge: `76cb3fc2d8e865884893236b3fc6dbf5990c0832`).
- **Keep `AME_ENABLED=false` and `--mode public-thin` inactive throughout Monday.**
