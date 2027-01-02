# T1 Cloudflare Diagnostic Correction (`yahoo-proxy` Worker `6432b567`)

**Date:** 2027-01-02  
**Status:** Corrected in code & diagnostics. **Existing Worker `6432b567` is healthy — do NOT replace unnecessarily.**

---

## 1. Correction of Earlier Inaccurate Reports
V1–V5 mistakenly reported `yahoo-proxy.breakoutcharts18.workers.dev` as **"broken / HTTP 400"** because `health_check.mjs`, `monday_live_verify.mjs`, and manual probes called `/health` and `/spark` (routes from our proposed replacement Worker), **not** the deployed Worker `6432b567`'s actual contract.

## 2. Verified Production Contract of Worker `6432b567`

| Request | HTTP | Latency | Bytes | `ACAO` | `Cache-Control` | Behaviour |
|---|---:|---:|---:|---|---|---|
| `/?symbols=RELIANCE,TCS&from=1798416000` | **`200`** | `241 ms` | `796 B` | `*` | `none` | **Healthy daily OHLCV** (`results[{s,rows[[date,o,h,l,c,v]]}]`) through `2027-01-01` |
| `/?symbols=RELIANCE,...,KOTAKBANK&from=1798416000` (10 syms) | **`200`** | **`204 ms`** | `4,047 B` | `*` | `none` | Clean batching |
| `/?symbols=RELIANCE&from=1798416000` (`Origin: https://evil.example`) | **`200`** | `28 ms` | `414 B` | `*` | `none` | Wildcard CORS (no origin allowlist) |
| `/?symbols=RELIANCE&from=1798416000&interval=5m` | **`200`** | `108 ms` | `414 B` | `*` | `none` | **Ignores `interval=5m`** (still daily OHLCV only) |
| `/?symbols=^NSEI&from=1798416000` | `400` | `35 ms` | `11 B` | `*` | `none` | Does not support indices |
| `/?symbols=RELIANCE` (missing `from`) | `400` | `70 ms` | `11 B` | `*` | `none` | `from` param mandatory |
| `/health`, `/spark`, `/?symbol=RELIANCE.NS` | `400` | `23–33 ms` | `11 B` | `*` | `none` | Routes do not exist on `6432b567` |

## 3. Caller Audit & Root Cause of Stale `live_quotes` / `intraday`
- **`scripts/fetch_live_yahoo.py` (`live-quotes.yml`)** and **`scripts/intraday_feed.cjs` (`intraday.yml`)** do **NOT** call `yahoo-proxy`. They call Yahoo directly (`140–175 ms HTTP 200`) and Groww (`434 ms HTTP 200`).
- **Actual root cause of stale `live_quotes` (`125.18h`) & `intraday` (`42.84h`):** GitHub Actions' `schedule` emitter silently omits most UTC morning (`03:45–10:30Z`) slots (`start_lag=0s`), plus Saturday market closure.
- **Public `--mode eod` frontend** disables `scripts/yahoo_quotes.js` (`window.__BC_DISABLE_YAHOO_QUOTES=true`), and `scripts/live_overlay.js` only calls `/spark` when the user manually enables `workerEnabled`.
- **Daily OHLCV vs Intraday:** Worker `6432b567` is a **daily OHLCV** proxy, not an intraday/live quote service.

## 4. Should You Replace `6432b567`?
- **For daily OHLCV only:** **NO.** Keep `6432b567` untouched.
- **Only deploy `workers/yahoo-proxy/worker.js` if you want:**
  1. Free Cloudflare **Cron Trigger** (`GH_DISPATCH_TOKEN`) to cure GitHub Actions' morning `schedule` omissions.
  2. Live delayed `/spark` + `^NSEI` indices for `live_overlay.js`.
  3. Origin-restricted CORS, edge `Cache-Control`, and `nosniff`.
- **Safety guarantee added:** `workers/yahoo-proxy/worker.js` now implements **`/?symbols=RELIANCE,TCS&from=<unix>`** backward compatibility (verified by `scripts/test_yahoo_proxy.mjs`), so any future upgrade preserves `6432b567`'s contract.
- **Low-risk alternative for backup cron without touching `6432b567`:** deploy the Cron Trigger as a **separate** tiny Worker (e.g., `t1-cron-dispatch`) or use a free external scheduler calling `workflow_dispatch`.

## 5. Corrected Live Diagnostics (`evidence/v5.3/corrected_health_check.json`)
- **`T1 Health Check: DEGRADED (ok=6, degraded=3, fail=0)`** (down from false `FAIL / CRITICAL`!).
- `yahoo_proxy_daily`: **`OK` (`HTTP 200`, `176 ms`, latest `2027-01-01`)**.
- `yahoo_proxy_spark_opt`: **`INFO`** (optional route not deployed on `6432b567`).
- Remaining genuinely degraded items: `live_quotes` (`125.18h`), `intraday` (`42.84h`), and `data_quality` (`stale: 2`).
