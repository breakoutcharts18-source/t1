# T1 Telegram Reliability & Validation Report

**Branch:** `engineering/production-reliability`  
**Audit Date:** 2027-01-02  
**Isolation Guarantee:** **Zero** messages were sent to the production Telegram channel or any live Telegram API endpoint. `paper-data` was **never** modified or decrypted. All validation used isolated in-memory mocks (`scripts/test_paper.mjs`, `scripts/test_telegram_validation.mjs`) and offline PNG rendering (`screen_chart.py` with `python3-pil` + `fonts-dejavu-core`).

---

## 1. Alert Pipeline Inventory & Screener Coverage

| Strategy / Pipeline | Entry Trigger Detection | Chart Generation | Telegram Delivery | Status |
|---|---|---|---|---|
| **Swing Lab (`vcp\|rr3_40`)** | EOD `portFiltered.openPositions` (`books.mjs`) + Intraday delayed quote `observeTriggers` (`triggers.mjs`) | **1D PNG** (`1200×940`, 50 bars + SMA20 + entry/stop) for `BUY`/`SELL`; text-only for `TRIGGER` | Yes (`paper.yml` & `intraday.yml`) | **Active — hardened in V2** |
| **Alpha Lab** | EOD `ENTERED_EOD` → next-open fill (`books.mjs`) + Intraday delayed quote `observeTriggers` (`triggers.mjs`) | **1D PNG** (`1200×940`) for `BUY`/`SELL`; text-only for `TRIGGER` | Yes (`paper.yml` & `intraday.yml`) | **Active — hardened in V2** |
| **Intraday R1 Breakout / S1 Breakdown / R1 Waves** | `intraday_feed.cjs` → `screens.mjs` (`matches()`) on 3m/5m bars | **Intraday PNG album** (`1200×800`, up to 4 charts/page, max 10 pages / 40 hits) | Yes (`intraday.yml --screens`) | **Active — fresh-candle gated** |
| **3BO / Three Patti** | `scripts/three_bo.cjs` → `eod/3bo.json` (batch only) | None | **Not wired** | **Gap (design below)** |
| **A+ Screener / Smart Radar** | Browser JS (`aplus_screener.js`, `smart_radar.js`) | None | **Not wired** | **Gap (no server-side ledger)** |
| **Genesis 2x / Other Strategies** | Browser JS (`genesis_2x.js`, other 22 Swing combos) | None | **Not wired** | **Gap (browser-only / unvalidated)** |

*Recommendation for 3BO / A+ / Genesis:* Do **not** blast screener matches into the paper-trade channel without owner approval. If desired later, add a dedicated opt-in `--bo3` adapter reading versioned `eod/3bo.json` (with `entry_monitor`-style stop/pivot validation, 1D chart via `dailyPanel`, and a separate owner toggle command `/t1bo3on` / `/t1bo3off` matching `/t1screenson`).

---

## 2. Defects Found & Fixed (`FIX-06`, `FIX-07` + V2)

| ID | File:Line | Defect | Fix Applied |
|---|---|---|---|
| `FIX-06` | `scripts/paper/run.mjs:74` | `--triggers` mode called `checkChannel()` without `{history}` — any queued EOD `BUY`/`SELL` drained during an intraday run lost its 1D chart | Passes `{history: paperHistories(null)}` (fetches exact `e.chartVersion`) |
| `FIX-07` | `scripts/paper/source.mjs:10-20,66-114` | Single-attempt fetches & `query2`-only Spark calls with zero batch logging | Added 1 transient retry (`429/500/502/503/504`/network), `query2 → query1` failover, and safe aggregate batch counts |
| `TG-V2-01` | `scripts/paper/books.mjs:31-38` | **CRITICAL:** Confirmed EOD `PAPER BUY` (with 1D chart & initial stop!) was suppressed to `'history only'` whenever an intraday text-only `TRIGGER` on the same day had `channelDelivery` in `['sent','unknown']`. An uncertain (`'unknown'`) timeout silenced the real `BUY` alert completely! | Removed `triggerAlreadySent` suppression so confirmed EOD `PAPER BUY` always queues with its 1D chart and initial stop (distinct copy: `ENTRY TRIGGER · Delayed quote observation · not a fill` vs `PAPER BUY · Initial stop ₹...`) |
| `TG-V2-02` | `scripts/paper/triggers.mjs:34-36` & `scripts/paper/source.mjs:89-95` | Coupled Alpha (`picks.session_date`) and Swing (`swing.lastDate`) together; a stale `daily_picks.json` completely disabled Swing trigger alerts (and vice versa) | Decoupled `alphaReady` and `swingReady` independently; also skips `picks.data_status === 'STALE'` |
| `TG-V2-03` | `scripts/paper/triggers.mjs:46,61-66` | Invalid stops (`stop >= pivot`) could pass into trigger alerts; `triggerSymbols().slice(0,300)` did not prioritize `swing.signals` ahead of `swing.forming` | Validates `stop > 0 && stop < pivot` (`cleanStop`); puts `swing.signals` symbols first before `.slice(0,300)` |
| `TG-V2-04` | `scripts/paper/channel.mjs:153-160` | Permanent HTTP `400` rejection on final text `sendMessage` stayed `'queued'` with `retryAt = +300s`, stalling all later events in an infinite retry loop | Marks permanent `400` (non-welcome) as `'rejected'` and continues draining subsequent batches; `429`/`401`/`403` still retry with backoff; `sendPhoto` `400`/`403` still falls back to `sendMessage` |
| `TG-V2-05` | `scripts/paper/channel.mjs:165-175` & `scripts/paper/run.mjs:10-18,83,97` | Events stuck in `'unknown'` (timeout/crash) were completely invisible in Actions logs | Added `deliverySummary(state)` and `logDeliveryCounts(state)` emitting safe integer-only counts (`sent=X queued=Y unknown=Z rejected=W`) + `::warning::` when `unknown > 0` (zero symbols/prices/IDs leaked) |

---

## 3. End-to-End Verification Checklist

| Requirement | Mechanism | Test Proof |
|---|---|---|
| Actual entry-trigger detection | `observeTriggers` checks `quote.price >= pivot`, `quote.price <= maxChasePx` (+3%), `validateQuoteForTrigger` session & freshness | `test_paper.mjs` #7–#8; `test_telegram_validation.mjs` #2 |
| Correct signal timestamps | IST session verification (`clock.session(now)`), `nextSession(signalDate) === session`, exact `entryDate` & `day` | `test_paper.mjs` #2, #8 |
| Fresh quote requirements | Rejects stale (>6m), future (>120s), holiday, closed-session, and pre-signal quotes | `test_paper.mjs` #6, #8 |
| Daily timeframe chart generation | `dailyPanel()` caps at exact `e.day` (zero look-ahead), 50 bars + SMA20, `1200×940` PNG via isolated `/usr/bin/python3 -I screen_chart.py`, checks PNG magic header | `test_paper.mjs` #27, #30 (real PNG bytes verified!) |
| Entry, stop-loss & target consistency | `BUY` prints fill price + `Initial stop ₹...`; `TRIGGER` prints delayed quote + `Reference stop` only when `0 < stop < pivot` | `test_paper.mjs` #16, #30; `test_telegram_validation.mjs` #1–#2 |
| Duplicate prevention | Deterministic IDs (`lab|symbol|entryDate|side`), `book.seen[key]` for intraday screens, write-before-send `'unknown'` receipt | `test_paper.mjs` #1, #7, #18, #23, #30, #32 |
| Delivery retry | `429` honors `retry_after` (min 60s) via `dest.retryAt`; `sendPhoto` `400`/`403` falls back to `sendMessage`; permanent text `400` marks `'rejected'` without blocking queue | `test_paper.mjs` #18, #31; `test_telegram_validation.mjs` #3–#4 |
| **Confirmed `BUY` not suppressed by uncertain `TRIGGER`** | Removed `triggerAlreadySent` suppression in `books.mjs:31-38` | **`test_telegram_validation.mjs` #1** (both `'unknown'` and `'sent'` verified) |
| Restart recovery & persistent receipts | Encrypted orphan `paper-data` (`AES-256-GCM`, HKDF-SHA256, fresh 12B IV), commit-before-send, optimistic concurrency check, `'unknown'` never auto-replayed | `test_paper.mjs` #9–#10, #32; `test_telegram_validation.mjs` #3 |
| Secure credential handling | `T1_PAPER_KEY` & `T1_PAPER_BOT_TOKEN` deleted from `process.env` immediately; strict `workflow_run` fork guards; `redirect: 'error'`; token never logged; fixed error strings | `test_paper.mjs` #12; Security Audit §3 |
| Public-channel privacy | `paperText()` emits only `lab`, `symbol`, `day`, `price`, `stop`/`reason` — strips `qty`, `net`, `strategy`, private notes | `test_paper.mjs` #16, #23, #30 |

---

## 4. Known Residual Operational Risks (Not Changed Without Approval)

1. **GitHub Actions cron lag blocks timely intraday alerts:** `intraday.yml` and `paper.yml` share the free-tier cron starvation problem documented in `T1-DATA-RELIABILITY-ARCHITECTURE.md`. `screens.mjs:29` drops intraday scans older than `5 min` (`now - fetched >= 5 * E.MIN`), which is correct to avoid stale alerts — external dispatch (Cloudflare Cron Trigger) is needed for timely delivery.
2. **Untrusted fetch & secrets co-located in `intraday.yml`:** Job `collect` fetches external Yahoo/Groww/NSE feeds and installs `python3-pil` in the same job that reads `T1_PAPER_KEY`/`T1_PAPER_BOT_TOKEN` (mitigated by env scrubbing, better split into 2 jobs in future).
3. **`TRIGGER` alerts remain text-only:** `charts.mjs:15` rejects `side === 'TRIGGER'`; adding a daily setup chart (with pivot + stop lines) for `TRIGGER` observations is a clean future enhancement once verified visually.
4. **Update backlog cap (`channel.mjs:185`):** Stops cleanly if `getUpdates` returns exactly 100 messages (tested by `test_paper.mjs:355`); owner may clear bot spam if ever triggered.
5. **Same-day weather on day-1 bootstrap (`books.mjs:135`):** `prev.weather || ctx.weather` is only used if a ledger has `prev.pending` with no saved `prev.weather` (normally impossible after day 1).
6. **Stale `swing.signals` trigger anchor:** In `swing_lab_engine.js:588`, `row.trigger` for `signals` is the signal-bar close rather than `hh10`. Confirm with owner whether `swing.signals` should trigger off `hh10` or signal close.
7. **3BO / A+ / Genesis Telegram coverage:** Intentionally not auto-enabled; requires owner decision on separate channel toggle commands.
