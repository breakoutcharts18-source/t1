# T1 Automation Reliability Report — Engineering V4

**Date:** 2027-01-02T09:44Z (15:14 IST, Saturday)  
**Scope:** Forensic audit of GitHub Actions scheduling, silent failures, and free resilient scheduling architecture.

---

## 1. Root Cause Proven — GitHub Actions `schedule` Omissions (`start_lag = 0s`)

Previous reports hypothesized "GitHub Actions morning cron starvation." V4 inspected actual repository settings, workflow states, run timestamps, and job start lags directly via `gh`:

- **Repository Actions Policy:** `enabled: true`, `allowed_actions: all`, `sha_pinning_required: false`. All 8 workflows are `active`.
- **Job `start_lag`:** **`0s` on every single inspected run** across all 5 scheduled workflows. Runners are **not** stuck queueing after dispatch.
- **Actual failure mode:** GitHub's `schedule` event emitter **silently omits cron slots during peak UTC morning (`03:45–10:30 UTC` = `09:15–16:00 IST`)**:

| Workflow | Configured Cron Demand | Observed Actual Emits / Day | Observed UTC Windows | Operational Impact |
|---|---|---|---|---|
| `live-quotes.yml` | `7,22,37,52 3-10 * * 1-5` (**32 req/day**) | **2 runs/day** | `10:35–10:55Z` (`16:05–16:25 IST`), `17:40–18:20Z` | Run `53128462921` (`2027-01-01T10:55Z`) checked `16:25 IST > 15:45 IST` and exited `outside_session`. **`live-data` frozen since `2026-12-28` (`124.36h` stale in V4 live health check).** |
| `intraday.yml` | ~**75 req/day** | **2–3 runs/day** | All **after `11:49Z` (`17:19 IST`+)** | Zero intraday captures during market hours. **`intraday` stuck on `2026-12-31` (`42.01h` stale, lagging `radar` `2027-01-01`).** |
| `paper.yml` | Market-session + EOD | **3 runs/day** | `11:10Z`, `20:56Z`, `21:21Z` | Post-close only. |
| `eod-auto-sync.yml` | Evening / morning | Ran `2027-01-02T07:46Z` (`53268067807`) | Morning UTC | **Still failing silently on `main`:** `JSONDecodeError: Unterminated string starting at: line 1 column 1999991 (char 1999990)` (job marked `success` because `FIX-01` is not yet merged). |
| `nse-pages.yml` | Push + EOD schedule | `53279155131` refreshed `2027-01-01` (`radar` age `0.11h` in V4) | `09:34Z` | Prior `push` runs `53189708972` & `53185332248` hit **`action_required`** (needs owner check of Actions fork/approval settings). |
| `t1-telegram-check.yml` (`475513673`) | Extra active workflow | Ran once (`2026-12-31T10:29Z`) on `codex/t1-notification-check-1cd8ef85` | Manual/branch | Audit & retire/disable if no longer needed. |

**Bottom line:** Merging code fixes to `main` fixes `eod-auto-sync.yml` truncation (`FIX-01`) and provider hardening, **but will NOT cure `live-quotes.yml` or `intraday.yml` staleness** while they rely solely on GitHub's best-effort `schedule` trigger during `03:45–10:30 UTC`.

---

## 2. Recommended Free Resilient Architecture (No Paid Services)

```text
[Primary]  Cloudflare Worker Cron Trigger (free tier, 100k req/day; 1 req/15m = ~32 dispatches/day)
           └─ Gates on NSE trading session (Mon–Fri + 2026–2027 holiday calendar, 09:10–15:40 IST)
           └─ Calls GitHub workflow_dispatch with fine-grained PAT (Actions: Write ONLY, 90d rotation)
[Backup]   GitHub Actions native `schedule:` (remains enabled as secondary trigger)
[Guard]    Workflow `concurrency:` group (`cancel-in-progress: false`) prevents duplicate runs
[Monitor]  scripts/health_check.mjs + scripts/generate_ops_dashboard.mjs (6h incident dedupe)
           └─ Emits `ops_health_summary.json` + standalone `ops-dashboard.html`
[Fallback] Last-known-good `live-data` / `intraday-data` retained with explicit STALE badge + age
```

### Free Scheduling Alternatives Compared

| Option | Free Quota | IST Morning Reliability | Secret Scope | Verdict |
|---|---|---|---|---|
| GitHub Actions `schedule:` only | Unlimited (public repo) | **Poor** (observed ~93% omission rate `03:45–10:30Z`) | None | Keep as **backup only** |
| **Cloudflare Worker `scheduled()`** (already written in `workers/yahoo-proxy/worker.js`) | **Free** (up to 5 Cron Triggers, 100k req/day) | **High** (deterministic UTC cron; invokes `workflow_dispatch` directly) | Single `GH_DISPATCH_TOKEN` secret (Actions R/W on `t1` only) | **Recommended Primary** |
| External free cron (`cron-job.org` etc.) | Free (~60s min) | High | Same `GH_DISPATCH_TOKEN` held by 3rd party | Acceptable fallback if avoiding CF secrets |
| Self-hosted runner / home PC | Free hardware | Depends on power/ISP | Runner token | Unsuitable while owner prepares for SSC CGL |

### Honest SLA Statement

Even with Cloudflare Cron Trigger firing `workflow_dispatch` deterministically every 15 minutes, **GitHub Actions + free Yahoo delayed quotes cannot guarantee exact 5-minute real-time fills**. Realistic honest SLA:
- **Swing-trading cadence target:** 15–20 minute delayed quote refreshes during `09:15–15:30 IST` (with occasional GitHub runner cold starts of 30–120s and Yahoo delay of ~15 min).
- **Explicit freshness policy:** UI and Telegram never claim `verified_realtime`; delayed data carries `delayed` + exchange timestamp + age. When a slot misses >30 min during market hours, data is labeled `stale` and actionable triggers fail closed.

---

## 3. Historical Archive Check — `2022-03-07` NSE Bhavcopy

- **Status:** **`RECOVERABLE_FROM_OFFICIAL_ARCHIVE`** (saved in `evidence/v4/bhavcopy_2022_03_07_recovery_proof.json`; CSV **not** committed and `studies/prepare.py` **not** modified).
- **Official source:** `https://archives.nseindia.com/products/content/sec_bhavdata_full_07032022.csv` (also mirrored on `nsearchives.nseindia.com`; zip `cm07MAR2022bhav.csv.zip`, 83,945 B).
- **Digest & shape:** `226,424 B`, SHA-256 `75b647e9381c4aeba7302ee71ea00c025f39806a1e85a9e8f1ace614616a9d93`, `DATE1 = ["07-Mar-2022"]`, **1,653 EQ symbols**.
- **Exact parity checks:**
  - **IN (`2022-03-04` → `2022-03-07`):** `1,647 / 1,647` exact `PREV_CLOSE == CLOSE_PRICE` matches (`0` mismatches).
  - **OUT (`2022-03-07` → `2022-03-08`):** `1,651 / 1,651` exact matches (`0` mismatches).
- **Data-quality note for research workspace:** `chartiny`'s `2022-03-06.csv` is mislabeled and actually holds `04-Mar-2022` rows. No prices were fabricated or interpolated; the consumed `2024–2026` holdout was **not** reopened.
