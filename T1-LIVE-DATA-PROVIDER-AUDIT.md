# T1 Live Data Provider Audit — Engineering V4

**Audit Date:** 2027-01-02 (Saturday; last completed NSE session `2027-01-01`)  
**Scope:** Empirical latency, timestamp accuracy, candle hygiene, coverage, rate limits, and data freshness taxonomy.

---

## 1. Provider Comparison Matrix (Empirical Probes)

| Provider | Endpoint / Script | HTTP / Latency | Session / Coverage | Freshness Classification | Findings & Reliability Caveats |
|---|---|---|---|---|---|
| **Yahoo Chart v8 (`1m`, `range=5d`)** | `query1`/`query2.finance.yahoo.com` (`intraday_feed.cjs`) | `HTTP 200`, ~29 KB (Windows Chrome UA) | **`1,876` 1m bars** for `RELIANCE.NS` (`2026-12-28`..`2027-01-01`) | **`delayed`** (or `stale` after session close) | `0` duplicates, `0` nulls, `0` out-of-session, `0` future bars. Breakdown: `375 × 4` (`12-28`..`12-31`) + `376` (`01-01`, incl. `15:30` bar). `regularMarketTime = 2027-01-01T15:39:30+05:30`. Note `previousClose = 1231.0` vs `chartPreviousClose = 1230.4` (use `previousClose`, never `chartPreviousClose` for day % change). |
| **Yahoo Spark Batch** | `fetch_live_yahoo.py` (15-symbol probe) | `HTTP 200`, **`114 ms`** | `15/15` returned (`5` indices + `10` equities), `15/15` have `previousClose` | **`delayed`** | Fast, reliable batch feed when actually scheduled. Stale `live-quotes.json` (`124.36h`) is caused by GitHub cron omission, **not** Yahoo Spark blocking. |
| **Groww Delayed Cash Chart** | `intraday_feed.cjs --probe` (`startTimeInMillis`/`endTimeInMillis`) | `HTTP 200` | **`376` 1m candles** (`09:15–15:30 IST`, `2027-01-01`), `0` dups | **`delayed`** | Strictly single requested NSE session when bounded by millis params. Good independent fallback for intraday candles. |
| **Cloudflare Yahoo Proxy (Deployed Legacy)** | `yahoo-proxy.breakoutcharts18.workers.dev` | **`HTTP 400`** (`147 ms`), `text/plain` `Bad request` | `0%` | **`unavailable`** | Broken on `/`, `/?symbols=...`, and `/health`. Replacement Worker ready in `workers/yahoo-proxy/worker.js` (4/4 local tests pass); awaiting owner deployment approval. |
| **NSE Official Archives (`sec_bhavdata_full`)** | `nsearchives.nseindia.com` / `archives.nseindia.com` | `HTTP 200` | `2027-01-01` + `2022-03-07` (`1,653` EQ syms) | **`eod`** | Authoritative EOD source. Verified 100% parity on `2022-03-07` recovery proof. |
| **NSE Charting (`symbolsDynamic`)** | `charting.nseindia.com` | `HTTP 200` | Valid symbol lookup; OHLC empty on Saturday | **`eod` / `unavailable` intraday off-session** | Useful metadata check; rate/cookie sensitivity limits bulk polling. |
| **Public EOD Mirror** | `ekdost-nse-data` `bhav/index.json` | `HTTP 200` | `2027-01-01`, `507` sessions | **`eod`** | Relabeled honestly in V2 UI as `'Public EOD mirror'` (never presented as official archive). |
| **Broker APIs (Zerodha Kite / Upstox / etc.)** | Not currently configured | N/A | Full real-time websockets | **`verified_realtime`** (if subscribed) | Out of scope for free public terminal (paid subscriptions & ToS restrict public redistribution of real-time feeds). |

---

## 2. Yahoo `User-Agent` HTTP 429 Observation (Honest Caveat)

- During V3/V4 probing, `query2.finance.yahoo.com/v8/finance/chart/RELIANCE.NS` returned **`HTTP 429 Too Many Requests`** with `X11; Linux x86_64` UA while returning **`HTTP 200`** on both `query1` and `query2` with the Windows Chrome UA already used by `fetch_live_yahoo.py` and `worker.js`.
- **Important engineering stance:** Treat this strictly as an empirical **provider reliability observation**, **not** a permanent fix or guarantee. Unofficial Yahoo endpoints may throttle, alter headers, or deprecate access without notice; all pipelines must retain Groww/last-known-good fallback, negative caching, exponential backoff, and strict stale-data labeling.

---

## 3. Canonical Data Freshness Taxonomy

Every API response, frontend badge, alert, and AME-03 envelope must use the 5-state enum defined in `T1-AME-INTEGRATION-CONTRACT.json`:

1. **`verified_realtime`** — Exchange-timestamped tick/bar <60s old from a licensed real-time broker/exchange feed (**currently unused** in T1 public terminal).
2. **`delayed`** — Delayed intraday quote/bar (typically ~15 min) within the active NSE session. **Never label as "LIVE" or "real-time".**
3. **`eod`** — Confirmed end-of-day settled session data (bhavcopy / verified mirror).
4. **`stale`** — Beyond freshness SLA (e.g., delayed quote >30 min old during market hours, or snapshot lagging `expectedSessionDate` such as `live_quotes` at `124.36h` and `intraday` at `42.01h`). Actionable triggers must fail closed.
5. **`unavailable`** — Provider returned HTTP error (e.g., legacy `yahoo_proxy` HTTP 400), timeout, or malformed/empty payload.

---

## 4. Bar Hygiene & Provider-Independent Interface

All candle consumers must reject:
- Duplicate timestamps
- Null / non-finite / non-positive OHLC prices
- Out-of-session timestamps (outside `09:15–15:30 IST` for regular cash session; muhurat/special sessions via calendar)
- Future-dated bars (`ts > ingestionTs + 60s`)

The versioned provider-independent abstraction (`fetchQuotes`, `fetchBars`, `getCalendar`, `getHealth`) is formalized in `T1-AME-INTEGRATION-CONTRACT.json` so future AME-03 modules never couple directly to Yahoo, Groww, or Cloudflare Workers.
