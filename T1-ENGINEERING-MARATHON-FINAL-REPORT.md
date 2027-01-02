# T1 Engineering Marathon II (V5.6 → V6.0) — Final Report

**Execution Date:** Saturday, `2027-01-02` (next NSE cash session: Monday `2027-01-04 09:15 IST`)  
**Existing Daily OHLCV Worker `6432b567`:** **KEPT UNTOUCHED** (`HTTP 200`, `0.24 s`)  
**Telegram Public Channel:** Untouched, `op_test` **not** re-triggered (`messageId = 5858` already delivered)  
**Research Safeguards:** PR #97 (`0779afc`), `alpha/`, `studies/`, `validation/`, `research/`, `data/`, consumed `2024–2026` holdout **100% untouched**; `AME_ENABLED=false`; `--mode public-thin` **inactive**; zero paid services or broker orders.

---

## 1. Status Matrix (Strictly Separated)

| Deliverable / Phase | Implemented | Tested | Merged | Deployed | Activated | Live-Verified | Blocked / Owner Action |
|---|---|---|---|---|---|---|---|
| **V5.6 PR #103 Forensic Audit & Release** | Yes | Yes (`82/82` + 2 mutations) | **`e155040`** | **`53290053909`** (`HTTP 200`) | Yes | Off-session only | None |
| **V5.6 Desktop & Mobile Browser Baseline** | Yes | 9×2 routes (`0` errs, `0px` ovx) | Yes | N/A | N/A | Yes (live `c2c895e9b1`) | None |
| **V5.7 12-Stage Latency Tracker (`latency_tracker.mjs`)** | Yes | Yes (`p50/p90/p95/p99` + skew) | Pending PR #104 | No | Ready | Unverified live Mon | Monday `2027-01-04` |
| **V5.7.1 NSE Universe Audit & Adaptive Config** | Yes | Yes (`enabled: false`) | Pending PR #104 | No | **Disabled** | N/A | Owner universe decision |
| **V5.8 Unified Signal Contract (`signal_event_contract.mjs`)** | Yes | Yes (9 screeners, replay/stale suppressed) | Pending PR #104 | No | Ready | N/A | 3BO/Three Patti alert approval |
| **V5.9 CSP + Font Fix + Parity (`public-thin`)** | Yes | **`0` CSP errs, `0` 404s, `94.3%` gz** | Pending PR #104 | No | **Inactive** | Staging only | Private host + repo visibility |
| **V6.0 Startup Fetch Dedupe (`fetch_dedupe.js`)** | Yes | **`44.85 MB` raw / `62→42` reqs** | Pending PR #104 | After CI | On merge | Local proxy verified | None |
| **Cloudflare `t1-cron-dispatch` v5.5** | Yes | `7/7` + mutation caught | **`e155040`** | No | **No** | No | **Owner CF deploy + 90d PAT** |
| **Monday `2027-01-04` Live Verification Kit** | Yes | Pre-open baseline ready | Pending PR #104 | N/A | Ready | **Not yet occurred** | Wait for Mon `09:15 IST` |

---

## 2. Key Technical Findings & Verified Improvements

1. **V5.6 — Independent Forensic Audit & Merge of PR #103:**
   - Diff: 18 files, `0` protected files touched, `0` dependency changes, `0` permission escalations, `0` unsafe exec/DOM patterns.
   - All 8 `.github/workflows/*.yml` checked for silent `|` / `|| true` exit-code masking → **all OK**.
   - **Mutation checks:** Sabotaging `DISPATCH_ENABLED` in `/tmp/worker.js` was caught (`RC=1`); direct guard assertions verified SSRF, holiday, invalid OHLC, stale, and future rejection.
   - Merged **PR #103** → `e155040366cc14bf6d81378278fc78b68ebff22d`; Pages deploy **`53290053909`** `SUCCESS` (`2027-01-02T11:25:01Z`); live site **`HTTP 200`**.

2. **V5.7 — Latency Instrumentation & Empirical Findings:**
   - Built [`scripts/latency_tracker.mjs`](scripts/latency_tracker.mjs) tracking all 12 stages with honest sample gating (`p95` requires `n>=20`, `p99` requires `n>=100`) and clock-skew rejection.
   - Historical `2026-12-28` Yahoo NSE Spark lag (`n=1,856`): `min=3s`, `p10=22s`, `p50=40s`, `p90=435s` (`^NSEI=34s`, `^BSESN=936s`). With `t1-cron-dispatch` 5m intraday cadence, estimated median pipeline lag is **`~3m 31s`** *(live Monday session required before claiming guaranteed `<3m` or `<5m`)*.

3. **V5.7.1 — Complete NSE Equity Universe & 49 F&O Exclusions (`T1-NSE-UNIVERSE-COVERAGE-REPORT.json`):**
   - Active NSE EQ series (Upstox): **`2,856`** → EOD radar: **`1,863`** → EOD eligible: **`1,706`** → valid `intraday-levels.json` (`2027-01-04`): **`1,700`**.
   - **Major mid/small-cap opportunity:** **`1,525` non-F&O cash equities already have valid `intraday-levels.json` ready for `2027-01-04`.** Added disabled config [`configs/intraday_cash_universe.json`](configs/intraday_cash_universe.json) (`enabled: false`) documenting the Cloudflare **50-subrequest/invocation free-tier ceiling** (Tier 3 `1,700` EQ = `85` batches → must run on GitHub Actions or shard).
   - **All 49 F&O exclusions identified:**
     - **`47 / 49`:** `unresolved_corporate_action` via `EkDost NSE` mirror (`3bdc8a8a`, `593` unresolved events across `475` symbols; split/bonus/consolidation only). Guard kept fail-closed.
     - **`2 / 49`:** **`ICICILIFE` (`INE726G01019`)** and **`LTM` (`INE214T01019`)** — genuinely missing from `live-quotes.json`, `eod/radar.json`, and `intraday-levels.json` (ticker-rename/master gap; neither old nor new symbol present).

4. **V5.8 — Complete Signal & Telegram Architecture (`scripts/signal_event_contract.mjs`):**
   - Unified immutable `t1-signal-event-v1` schema covering all 9 screeners (`INTRADAY_R1_BULL`, `S1_BEAR`, `R1_WAVE`, `SWING_LAB`, `ALPHA_LAB`, `VCP`, `3BO`, `3BO_PRO`, `THREE_PATTI_PRO`), strict `stopRef: null` when absent, automatic replay/stale suppression, and private-field rejection (`qty`, `capital`, `pnl`, etc.).
   - Verified production status: Intraday 3m/5m (PNG/album) + Swing Lab + Alpha Lab (1D PNG for BUY/SELL, text for TRIGGER) are **LIVE**; `3BO`, `3BO_PRO`, `THREE_PATTI_PRO` remain **UI/EOD only** pending owner approval.

5. **V5.9 — Full-Surface Exposure, CSP & Parity Hardening:**
   - Added strict `<meta http-equiv="Content-Security-Policy">` + `no-referrer` to `public-thin` mode (**dropped `frame-ancestors` from meta** after Playwright caught the browser warning — documented for HTTP headers instead) and fixed missing `fonts/` copy (`dm-sans.woff2` 404).
   - Verified `public-thin`: **`0` CSP errors, `0` 404s, `0.30 MB` assets (`-91%`), `0` proprietary client modules**.
   - Fresh `2027-01-01` projection parity: **`raw: 5,428,288 → 409,000 B (-92.5%)`**, **`gzip: 639,384 → 36,516 B (-94.3%)`**, `0` mismatches, `0` leaks.
   - **Honest residual exposure:** 15 proprietary strategy files remain in public GitHub repo history across 96 branches; hiding frontend JS alone does not protect historical repo source.

6. **V6.0 — Live Browser Audit & Startup Duplicate-Fetch Elimination:**
   - Live V5.6 baseline (`1440×900` & `390×844`, 9 routes): `0` errors, `0px` horizontal overflow, `62` reqs / **`14.98 MB`** transfer (`live-fundamentals.json` `2.80 MB` gzip fetched **3×**!), `localStorage = 2.91 MB` (`breakouts-server-radar-v1 = 2.54 MB`).
   - Added [`scripts/core/fetch_dedupe.js`](scripts/core/fetch_dedupe.js) (20s auto-GC TTL, same-origin allowlist, never caches live quotes/POSTs/query-strings/errors).
   - **Measured V6.0 local proxy benchmark vs live Pages:**
     - Requests: **`62 → 42` (`-32.3%`)**
     - Duplicate JSON eliminated: **`12` hits = `44,848,363 B` raw (`~6.4 MB` gzip saved per cold load!)**
     - `pageErrors: []`, `overflowX: 0`, `domNodes: 3,734`.

---

## 3. Evidence Packages Generated (All Verified `testzip: OK`, `secretHits: 0`)
- `T1-ENGINEERING-V5.6-EVIDENCE.zip` (audit, mutation proof, desktop/mobile screenshots + baseline JSON)
- `T1-ENGINEERING-V5.7-LATENCY-EVIDENCE.zip` (`latency_tracker.mjs`, empirical probes, `configs/intraday_cash_universe.json`)
- `T1-NSE-UNIVERSE-COVERAGE-REPORT.json` (`2,856` EQ funnel, all 49 F&O exclusion records, capacity math)
- `T1-ENGINEERING-V5.8-ALERTS-EVIDENCE.zip` (`signal_event_contract.mjs`, replay suite, capability matrix)
- `T1-ENGINEERING-V5.9-PRIVATE-BACKEND-EVIDENCE.zip` (`projection_parity_2027_01_01.json`, bundle audits, CSP screenshot)
- `T1-ENGINEERING-V6.0-EVIDENCE.zip` (`fetch_dedupe.js`, `after_dedupe_desktop.json`, desktop screenshot, `T1-MASTER-OPERATIONS-DASHBOARD.html`)
- `T1-MONDAY-LIVE-VERIFICATION-KIT.zip` (`T1-MONDAY-2027-01-04-VERIFICATION.md`, `monday_live_verify.mjs`, `ops-monitor.yml`, `generate_ops_dashboard.mjs`)
- `T1-MASTER-OPERATIONS-DASHBOARD.html`
- `T1-CLOUDFLARE-OWNER-ACTIVATION-GUIDE.md`
- `T1-EXACT-NEXT-ACTIONS.md`

---

## 4. Rollback Checkpoints
- Revert Marathon II PR: `git revert -m 1 <marathon_merge_sha>`
- Revert PR #103 (V5.5): `git revert -m 1 e155040366cc14bf6d81378278fc78b68ebff22d`
- Revert PR #102 (V5.4): `git revert -m 1 d839f0763cc8e28fa37920b89278193340352c33`
- Halt Cloudflare scheduler instantly: set `DISPATCH_ENABLED = "false"` in `t1-cron-dispatch`.
