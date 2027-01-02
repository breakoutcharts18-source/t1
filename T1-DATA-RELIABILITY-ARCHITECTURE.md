# T1 Data Reliability & Scheduling Architecture

**Branch:** `engineering/production-reliability`  
**Audit Date:** 2027-01-02 (Saturday, 04:45–04:55 UTC / 10:15–10:25 IST)  
**Guiding Principle:** Never label delayed or stale data as real-time; never promise SLAs that free infrastructure cannot deliver.

---

## 1. Root Causes Diagnosed (Live Verified)

| Problem | Verified Evidence | Root Cause | Status |
|---|---|---|---|
| `eod-auto-sync.yml` silently dead (12+ runs marked `success`) | Run `53228006072` (`2027-01-02T01:14Z`): `JSONDecodeError` at char `1,999,990` | `radar.json` grew to `2,541,342` B (> `2,000,000` cap) and `except: SystemExit(0)` masked failure | **Fixed (`FIX-01`)** — cap raised to `12 MB` + overflow check + exit `1` |
| `live-data` stale since `2026-12-28T05:22Z` | All scheduled runs (`53128462921`, `53015450646`, `52949438530`, `52808191663`, etc.) fired at `10:35–10:55Z` & `17:40–18:20Z` (after market close!) | GitHub Actions free-tier cron starvation during peak UTC morning (`03:45–10:00Z` / `09:15–15:30 IST`) | **Architecture designed below**; outage visibility + `nse-pages.yml` `data-quality.json` hookup **fixed in V2** |
| `intraday-data` stale since `2026-12-31T15:43Z` (missed `2027-01-01`) | `intraday.yml` `schedule` fired at `12:08Z` & `18:03Z` on `2027-01-01`; `175/224` symbols | Same GitHub Actions cron starvation; F&O sweep takes minutes | **Architecture designed below**; `data-quality.json` hookup **fixed in V2** |
| `yahoo-proxy.breakoutcharts18.workers.dev` returns `HTTP 400 Bad request` | Live probe to `/`, `/?symbols=RELIANCE.NS`, and `/health` all return `text/plain` `b'Bad request'` with `Access-Control-Allow-Origin: *` | Live deployed Worker is **not** `workers/yahoo-proxy/worker.js` (repo version returns JSON on `/health` and restricts CORS); legacy Worker script was never replaced | **Repo Worker hardened (V2)**; owner must deploy via Dashboard / `wrangler` |
| `edge-history.yml` failing since Dec 24 (`51629327338`, `52506572080`) | `chartiny/nse-sec-bhavdata-full` (`c0951d5a...`) has `2022-03-04`, `2022-03-06` (whose `DATE1` column is actually `04-Mar-2022`!), `2022-03-08` — **missing `2022-03-07`** | Upstream archive gap; `studies/prepare.py:95` enforces pinned-only policy with no direct NSE fetch | **Blocked on owner/research** — never fabricate prices; supply verified `sec_bhavdata_full_07032022.csv` or mark date unavailable in `studies/` |
| `data-quality.json` reported `stale: 0` while live/intraday were days old | Live JSON has 19 keys (`healthy=6, partial=13, stale=0, unavailable=0`); neither `live_quotes` nor `intraday_scans` was present | `nse-pages.yml:679` ran `production_data_audit.py _site` without `--live-quotes` / `--intraday` | **Fixed in V2** (fetches `origin/live-data` & `origin/intraday-data` read-only into `/tmp/` and passes both flags) |
| Silent `universe-history/index.json` reset risk | `nse-pages.yml:565` ran `curl ... \|\| rm -f` before `build_universe_history.cjs` | Transient fetch failure wiped prior history silently | **Fixed in V2** (HTTP `404` initializes; any non-200/empty exits `1`) |
| `fetch_live_yahoo.py` silent failures & misleading `"3-5"` label | `outcome == "provider_failed"` exited `0` when prior file existed; swallowed calendar load errors; hardcoded `"delayedMinutes": "3-5"` | Unseen outages & over-promised delay metadata | **Fixed in V2** (`--fail-on-provider-error`, `stderr` calendar warning, radar fetch retry, `"delayed"` + `delayCaveat`) |
| Calendar drift (`2026-02-01` Budget Sunday, `2027` holidays) | `entry_monitor.js` excluded weekends unconditionally; `worker.js` was Mon–Fri only; `nse-pages.yml` lacked `Swing.setCalendar()` | Multiple duplicated holiday lists | **Fixed (`FIX-02`, `FIX-03`, V2 `entry_monitor.js` & `worker.js`)** |
| Corporate-action coverage | Live `radar.json`: `adjustment: {status: partial, events_received: 1427, events_applied: 67, unresolved_events: 593}` | Unresolved/ambiguous exchange corporate-action descriptions remain conservatively excluded from adjustment rather than guessed | Documented as `partial`; safe conservative exclusion retained (`593` unresolved) |
| Third-party mirror masked as official NSE | `scripts/eod_client.js:27` mapped `ekdost`/`sandeep`/`tejhq` → `'NSE EOD archive'` | Cosmetic string obscured mirror provenance | **Fixed in V2** → `'Public EOD mirror'` |
| `refresh_live_data.py` exits `0` on upstream errors | Lines `726` prints summary & returns `0` even if `errors` populated | Keeps partial EOD Pages deploy green; relies on `data-quality.json` | Intentional partial-resilience; tracked via `data-quality.json` (`attention`) |

---

## 2. Free / Low-Cost Scheduling Architecture Evaluation

GitHub Actions `schedule:` triggers are **best-effort only** and routinely experience 2–7 hour starvation during `03:30–10:30 UTC` (which covers the entire NSE cash session `09:15–15:30 IST`!).

| Architecture Option | Cost | Expected Latency (NSE Hours) | Reliability | Pros / Cons |
|---|---|---|---|---|
| **A. GitHub Actions `schedule:` only (current)** | Free | **Unreliable** (verified 2–7h lag; 0 market-hour runs in 4 days) | Poor | Zero setup, already failing intraday freshness requirements |
| **B. Cloudflare Worker Cron Trigger → GitHub `workflow_dispatch` (Recommended for free tier)** | Free (100k req/day; 5 cron triggers/acct) | **~1–3 min** trigger precision (+ ~1–2 min GH runner start) | High | External cron bypasses GitHub's `schedule:` queue completely! Uses a fine-grained PAT (`actions: write` only on `breakoutcharts18-source/t1`) stored as a Cloudflare secret (`GH_DISPATCH_TOKEN`). Worker checks IST calendar before dispatching `live-quotes.yml` / `intraday.yml` / `eod-auto-sync.yml` |
| **C. cron-job.org / UptimeRobot / EasyCron → GitHub `workflow_dispatch`** | Free | **~1–5 min** | Medium–High | No Cloudflare coding required, but stores a GitHub PAT on a third-party service (less desirable than Cloudflare Workers) |
| **D. Cloudflare Worker direct `/spark` edge proxy (browser pull)** | Free | **~3–5 min** edge-cached Yahoo delayed quotes (only when user opens T1!) | High (if Yahoo allows CF IPs) | Already implemented & hardened in `workers/yahoo-proxy/worker.js`! Ideal companion to Option B for interactive viewing; *caveat:* Yahoo intermittently blocks shared Cloudflare egress IPs with HTTP 429/403 — always keep fallback to `live-data` branch |
| **E. Local/self-hosted runner or free Oracle/VPS cron** | Free–₹500/mo | **~1–2 min** (full control) | Highest (if machine stays online) | Best if `T1` needs rock-solid intraday reliability or authenticated broker quotes; requires keeping machine online `09:00–16:00 IST` Mon–Fri |

### Recommended Target Architecture (Zero Monthly Cost)

```
┌─────────────────────────────────────────────────────────────────────────┐
│  1. Cloudflare Worker (free tier) — TWO lightweight roles               │
│     • HTTP: /health, /?symbol=..., /spark?symbols=... (edge-cached,     │
│             calendar-aware, Indian-symbol-only, nosniff, neg-cached)    │
│     • Cron (optional, owner secret GH_DISPATCH_TOKEN):                  │
│             */15 3-10 * * 1-5 -> POST workflow_dispatch live-quotes.yml │
│             */10 3-10 * * 1-5 -> POST workflow_dispatch intraday.yml    │
│             */30 11-18 * * 1-5 -> POST workflow_dispatch eod-auto-sync  │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │                                         │
                ▼                                         ▼
     GitHub Actions (main)                     Browser T1 (optional toggle)
  • live-quotes.yml  -> live-data branch      • Uses Worker /spark when enabled
  • intraday.yml     -> intraday-data branch  • Falls back to live-data JSON
  • eod-auto-sync    -> dispatches nse-pages  • Shows STALE if >6m (never LIVE)
  • nse-pages.yml    -> _site + data-quality.json (now audits live + intraday!)
  • paper.yml        -> paper-data (encrypted) + Telegram channel
```

> **Honest SLA Statement:** Even with Option B + Option D, **Yahoo Finance is an unofficial, delayed, best-effort feed**. T1 must never label Yahoo quotes as "real-time", "live exchange tick", or guaranteed fill prices. Genuine real-time NSE quotes require an authorized exchange/broker feed (e.g., Zerodha Kite Connect / Dhan / FYERS / Angel One via `local-companion/market-lab/`).

---

## 3. Built-In Safeguards Now Implemented

- **Retries & failover:** `fetch_live_yahoo.py` (`query2`/`query1`, exponential backoff, 6-batch circuit breaker, radar fetch retry); `paper/source.mjs` (transient retry + `query2`→`query1` failover); `intraday_feed.cjs` (2-error batch tolerance + Yahoo→Groww→NSE fallback); `worker.js` (`query2`→`query1` + 150ms retry).
- **Freshness validation:** `merge_snapshots` rejects future timestamps (`+120s`), preserves monotonic timestamps (never advances `fetchedAt` on `no_newer_rows`), drops ≥5× symbol-collision outliers; `intraday_feed.cjs` `combine()` compares per-timeframe timestamps so fresher rows beat stale priority sources (`FIX-05`).
- **Failure visibility:** `eod-auto-sync.yml` exits `1` on bad `radar.json`; `live-quotes.yml` passes `--fail-on-provider-error` and emits `::warning::` on `partial`; `nse-pages.yml` passes `--live-quotes` & `--intraday` into `production_data_audit.py` so `data-quality.json` exposes staleness honestly.
- **Last-known-good fallback & idempotency:** Failed `live-quotes.yml` / `intraday.yml` / `nse-pages.yml` runs never overwrite prior published artifacts; `nse-pages.yml` refuses to reset `nse-isin-universe-history.json` or `universe-history/index.json` on transient non-404 errors; `live-quotes.yml` publishes single-commit orphan history to keep repo size small.
- **Calendar consistency:** `data/sebi-rules.json` (2026 & 2027 official NSE holidays + `2026-02-01` Budget Sunday regular session) now drives `swing_engine.js`, `bhavcopy_fallback.py`, `build_eod.mjs`, `entry_monitor.js`, `fetch_live_yahoo.py`, and `workers/yahoo-proxy/worker.js`.

---

## 4. Remaining Owner-Action Items

1. **Deploy hardened `workers/yahoo-proxy/worker.js`** to `yahoo-proxy.breakoutcharts18.workers.dev` via Cloudflare Dashboard or `npx wrangler deploy --config workers/yahoo-proxy/wrangler.toml`, then verify `GET /health` returns JSON `{"ok":true,...}`. (Note: test whether Yahoo allows Cloudflare's egress IP from `/spark?symbols=^NSEI,RELIANCE.NS`.)
2. **Optional free Cron Trigger:** Create a fine-grained GitHub PAT scoped **only** to `breakoutcharts18-source/t1` (`Actions: Read and write`), save it in Cloudflare Worker secret `GH_DISPATCH_TOKEN`, and add a scheduled handler to dispatch `live-quotes.yml` / `intraday.yml` / `eod-auto-sync.yml` on IST schedule.
3. **`edge-history.yml` (`2022-03-07`):** Either supply a verified local `sec_bhavdata_full_07032022.csv` in an authorized pinned archive, or approve the research agent updating `studies/prepare.py` to treat `2022-03-07` as unavailable (never fabricate). Also investigate `chartiny/nse-sec-bhavdata-full`'s mislabeled `2022-03-06.csv` (contains `04-Mar-2022`).
4. **Upstream SHA pinning:** Pin `aswinv90/indian-market-historical-data`, `prathmeshgupta/nse-security-master`, `SandeepMandhan/ekdost-nse-data`, and `xang1234/stock-screener` to commit SHAs or an explicit automated update job in `nse-pages.yml` / `validate-radar.yml`.
5. **Corporate-action resolver:** Monitor the `593` unresolved events in `radar.json` (`adjustment.status: partial`); keep unresolved names excluded from adjusted signals until verified.
