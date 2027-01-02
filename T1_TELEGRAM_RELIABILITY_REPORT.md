# T1 Telegram Reliability Report

**Safety Confirmation:** Zero experimental or test messages were sent to the production Telegram channel. All verification used mocks, isolated in-memory Git stores, local PNG rendering tests (`python3-pil` + `DejaVuSans`), and read-only `--probe` against public Pages JSONs.

---

## 1. Existing Alert Pipelines Audited

| Pipeline | Entry Point | Destination | Chart Attachment | Trigger Basis |
|---|---|---|---|---|
| **Swing Lab EOD paper trades** | `paper.yml` → `scripts/paper/run.mjs` → `books.mjs` (`swingBook`) | Single verified owner channel (`channel.mjs`) | 1D candlestick PNG + 20D SMA + volume (`charts.mjs` / `screen_chart.py`) | Confirmed EOD `portFiltered.openPositions` (`BUY`) & `fills` (`SELL`), version-matched to `radar.version` |
| **ALPHA Lab EOD paper trades** | `paper.yml` → `scripts/paper/run.mjs` → `books.mjs` (`alphaBook`) | Same single verified channel | 1D candlestick PNG + 20D SMA + volume | Confirmed EOD `ENTERED_EOD` queued to next-open fill (`BUY`) & exits (`SELL`), version-pinned |
| **Intraday Alpha & Swing entry triggers** | `intraday.yml` → `run.mjs --triggers` → `triggers.mjs` | Same single verified channel | Text only (`channel.mjs:119` returns `null`) | Delayed Yahoo Spark quote crossing `pivot <= price <= maxChasePx` (fresh ≤6m, same NSE session, next session after matching EOD) |
| **Intraday Pivot Screens (5m R1/S1, 3m R1 wave)** | `intraday.yml` → `intraday_feed.cjs` → `run.mjs --screens` → `screens.mjs` | Same single verified channel | 3m/5m candlestick PNG album (≤4 panels/page, ≤10 pages) | Completed closed bars with `hit.first === hit.t && hit.t === last.t && status === 'Delayed'` |
| **3BO / 3 Patti & other strategies** | **No Telegram pipeline wired** | UI / `eod/3bo.json` / `daily_picks.json` only | N/A | Display-only in T1 web app (`#radar` → `3BO`, `#genesis`, `#alerts`) |

*Legacy direct DM and group alert paths are retired via `channel.mjs:25-35` (`migrate()` sets `route='channel-only'`).*

---

## 2. Verification Matrix

| Reliability Requirement | Status | Verified Details |
|---|---|---|
| Trigger-based alert generation | Verified | Only transitions (`new BUY`/`SELL`, first `TRIGGER` crossing, first `hit.first === hit.t` intraday bar) enqueue events; no periodic spam repeats. |
| Setup vs confirmed entry distinction | Verified | `TRIGGER` labels `"ENTRY TRIGGER · Delayed quote observation · not a fill"`; EOD `BUY`/`SELL` labels `"PAPER BUY/SELL"` with `Initial stop`. |
| Daily candlestick chart generation | Verified (`33/33` tests pass) | `charts.mjs` + `screen_chart.py` verified locally with `python3-pil` & `DejaVuSans.ttf`; stops strictly at `e.day` (zero future candles plotted). |
| Chart & alert delivery consistency | **Fixed (`FIX-06`)** | Previously `run.mjs:74` (`--triggers`) called `checkChannel()` without `history`, causing any queued EOD `BUY`/`SELL` flushed during an intraday run to downgrade to `"Daily chart unavailable"`. Fixed by passing `{history: paperHistories(null)}`. |
| Duplicate prevention | Verified | Deterministic IDs (`lab\|symbol\|entryDate\|side` and `lab\|symbol\|signalDate\|TRIGGER`); durable receipt `channelDelivery='unknown'` committed to encrypted `paper-data` **before** Telegram HTTP POST so timeouts never replay duplicates. |
| Retry behavior | Verified + Improved (`FIX-07`) | Explicit `429` (`retry_after`) re-queues with `retryAt`; explicit `400/403` media refusals fall back to text once; ambiguous timeouts stay `'unknown'`. Added `query2 → query1` failover & transient `429/5xx` retry to `paper/source.mjs`. |
| Stale signal rejection | Verified | `screens.mjs` rejects `now - fetched >= 5m` and non-`'Delayed'` bars; `triggers.mjs` uses `validateQuoteForTrigger` (≤6m, same session, `09:15–15:30 IST`, `sebi-rules.json` holidays). |
| Entry & exit state tracking | Verified | Encrypted `paper-data` branch tracks `swing.open`, `alpha.open`, `alpha.pending`, `alpha.closed` (80 cap), and `events`. `store.mjs` uses atomic git `commit-tree` with parent check. |
| Recovery following downtime | Partial | EOD `books.mjs` detects session gaps (`'Gap in published sessions'` / `'Session gap · missed orders skipped'`) without fabricating missed fills. **Open caveat:** `alphaBook:144` clears `prior.pending = []` after a single missing/locked open bar instead of retrying up to `expirySessions = 3`. |
| Channel delivery & permissions | Verified | Every run calls `getUpdates` (for `/t1unlink`, `/t1screenson`, `/t1screensoff`, `/t1channel`), `getChat` (verifies `type === 'channel'` & pinned ID), and `getChatMember` for both bot and paired owner (`can_post_messages === true`). |
| Secure credential handling | Verified | `T1_PAPER_KEY` & `T1_PAPER_BOT_TOKEN` deleted from `process.env` immediately after init (`run.mjs:50-51`, `store.mjs:11-12`); `redirect: 'error'`; fixed sanitized error messages (never interpolate tokens, URLs, or response bodies); AES-GCM encrypted `paper-data` with fresh nonces. |

---

## 3. Verified Issues & Open Tradeoffs

1. **`[FIXED]` `FIX-06` — Missing daily chart loader in `--triggers` (`scripts/paper/run.mjs:74`):** Queued EOD `BUY`/`SELL` alerts delivered during an intraday trigger check lost their versioned daily PNG chart and printed `"Daily chart unavailable"`. Fixed by passing `{history: paperHistories(null)}`.
2. **`[FIXED]` `FIX-07` — Fragile Yahoo Spark fetch & silent failure (`scripts/paper/source.mjs:78-92`):** Only tried `query2.finance.yahoo.com` with no retry/failover and zero aggregate logs. Added `query1` failover, transient retry, and safe aggregate logging (`Trigger quote batches: ok=X/Y failed=Z quotes=A/B`).
3. **`[FIXED]` `FIX-05` — Stale Yahoo overwriting fresher Groww/NSE bars (`scripts/intraday_feed.cjs:175-187`):** Could distort intraday pivot screen alerts when Yahoo lagged behind Groww.
4. **`[OPEN — DESIGN TRADEOFF]` `TRIGGER` suppresses confirmed `BUY` chart alert (`scripts/paper/books.mjs:31-38`):** If an observation-only text `TRIGGER` on day `D` is `'sent'` or `'unknown'`, the confirmed EOD `BUY` paper-trade alert (with its **daily candlestick chart** and `Initial stop`) is marked `'history only'` and never posted to Telegram. Notably, if `TRIGGER` failed as `'unknown'` (timeout before Telegram received it), the user receives **neither** alert. Consider either: (a) keeping `TRIGGER` text-only for intraday heads-up and allowing confirmed `BUY` chart posts as a distinct confirmation, or (b) attaching the chart to `TRIGGER` — requires owner sign-off since it changes channel message volume.
5. **`[OPEN]` Coupled EOD session gate in `triggers.mjs:35` & `source.mjs:67`:** If `daily_picks.json` lags `swinglab.json` (e.g., picker fails in CI), Swing intraday triggers are also silenced.
6. **`[OPEN]` `triggers.mjs:49` passes `'forming'` for `swing.signals` items:** Numerically identical `maxChasePx` (`trigger * 1.03`), though semantic label should distinguish `'signal'` vs `'forming'`.
7. **`[OPEN]` GitHub Actions cron starvation:** Because `intraday.yml` crons fired only 3 times on `2027-01-01` (all after 17:19 IST!), intraday 3m/5m screen alerts cannot meet their `<3m` / `<5m` freshness windows from GitHub's free cron scheduler alone. An external scheduled dispatcher (e.g., Cloudflare Worker cron hitting `workflow_dispatch` or polling externally) is needed for reliable intraday cadence.
8. **`[OPEN]` `paper/run.mjs:89` & `channel.mjs:137-159` stuck `'unknown'` visibility:** Events left in `'unknown'` after a Telegram network timeout have no automated operator alert/summary in Actions job summary (intentionally never auto-retried to avoid duplicate posts).
