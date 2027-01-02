# T1 Engineering Handover

**Branch:** `engineering/production-reliability`  
**Base (`main` / `origin/main`):** `a95845bd1b9a7a56b3f52add0ba19115e388569e`  
**Prior Commits:** `9994325` (`FIX-01`..`FIX-25`), `e8df16a` (V1 deliverables)  
**Latest Update:** V2 hardening pass (`2027-01-02`) — independent verification, 19 new fixes (`V2-01`..`V2-19`), mocked Telegram validation, full parity & security audits, mobile/cache fixes.

---

## Deliverable Index

### V2 Consolidated Deliverables (Latest)
- [`T1-PRODUCTION-READINESS.md`](./T1-PRODUCTION-READINESS.md) — Executive verdict, mission summary, test matrix, owner approvals
- [`T1-ENGINEERING-FIX-LEDGER-V2.md`](./T1-ENGINEERING-FIX-LEDGER-V2.md) — Independent audit of `FIX-01`..`FIX-25` + `V2-01`..`V2-19`
- [`T1-SCREENER-PARITY-REPORT.md`](./T1-SCREENER-PARITY-REPORT.md) — Rule-level comparison across 3BO/Three Patti, Swing Lab, Alpha Lab, VCP, A+, Entry Monitor, and Portfolio Sim
- [`T1-TELEGRAM-VALIDATION.md`](./T1-TELEGRAM-VALIDATION.md) — Full Telegram pipeline audit, `BUY`/`TRIGGER` fix, mock-isolated proof, coverage gaps
- [`T1-DATA-RELIABILITY-ARCHITECTURE.md`](./T1-DATA-RELIABILITY-ARCHITECTURE.md) — Root causes, free Cloudflare Cron Trigger scheduling design, honest SLA policy
- [`T1-SECURITY-AND-HOSTING-PLAN.md`](./T1-SECURITY-AND-HOSTING-PLAN.md) — Redacted secrets audit, exposed JS IP inventory, 2-repo private-CI/public-UI migration plan
- [`T1-RELEASE-AND-ROLLBACK.md`](./T1-RELEASE-AND-ROLLBACK.md) — Staging compatibility, draft PR & merge checklist, rollback procedure

### V1 Deliverables (Historical Baseline)
- `T1_PRODUCTION_AUDIT.md`, `T1_ENGINEERING_FIX_LEDGER.md`, `T1_SCREENER_IMPLEMENTATION_MAP.md`, `T1_TELEGRAM_RELIABILITY_REPORT.md`, `T1_REGRESSION_RESULTS.md`

---

## Quick Status For Owner (Zero Maintenance Needed Until Ready)

- **Nothing was pushed, merged, or deployed to production.** `main`, PR #97 (`research/phase01-local`), `data/edge-history.json`, `alpha/reports/*`, `paper-data`, `live-data`, `intraday-data`, and the live Telegram channel are untouched.
- **Zero live secrets or tokens were found** in the working tree or 52-commit history.
- **All safe, reversible engineering defects are fixed and tested locally** (74/74 executable JS tests pass, 24/24 JS reliability groups, 9/9 Python reliability tests, 4/4 mocked Telegram validation tests, 33/33 `test_paper.mjs`, 7/7 `alpha/` scripts incl. `test_data_health.py` with `duckdb`, Playwright `test_paper_ui.py` & `test_terminal_ui.py` at 390px/1280px/1440px, `audit_production_html.py`, and mobile `390×844` dock clearance).
- **Highest-value owner actions after exams (in order):**
  1. Push `engineering/production-reliability` & open a draft PR (see `T1-RELEASE-AND-ROLLBACK.md`), confirm CI green, then merge to deploy (`eod-auto-sync.yml`, `data-quality.json`, Telegram `BUY` fix, mobile chart FAB fix, cache eviction, ETag `no-cache`).
  2. Replace the legacy HTTP 400 script on `yahoo-proxy.breakoutcharts18.workers.dev` with `workers/yahoo-proxy/worker.js` (Dashboard paste or `wrangler deploy`).
  3. Optionally add a free Cloudflare Worker Cron Trigger dispatching `live-quotes.yml` / `intraday.yml` / `eod-auto-sync.yml` to solve GitHub Actions morning cron starvation.
  4. Decide on the remaining strategy-parity / `2022-03-07` bhavcopy / 2-repo IP protection questions listed in `T1-PRODUCTION-READINESS.md` §3.

---

## Known Open Blockers / Dependencies (Unchanged & Tracked)

1. **`yahoo-proxy.breakoutcharts18.workers.dev` live deployment** — returns HTTP 400 `b'Bad request'` until owner deploys `workers/yahoo-proxy/worker.js`.
2. **GitHub Actions morning cron starvation** — requires external trigger (Cloudflare Cron Trigger recommended) for timely intraday sweeps.
3. **`edge-history.yml` missing `2022-03-07` bhavcopy** — upstream `chartiny/nse-sec-bhavdata-full` lacks `2022-03-07` (and `2022-03-06.csv` holds `04-Mar-2022`).
4. **Pre-existing legacy tests** — `scripts/test_radar_sources.py` (targets pre-v5.0 `nse_health.py`), `scripts/test_nse_ingest.py` (retired MCP module), `scripts/test_phd_brsr_dataset.cjs` (needs external fixture arg).
5. **Corporate-action resolver** — `593` unresolved events in live `radar.json` (`adjustment.status: partial`); conservatively excluded.
6. **Parallel research branch** — PR #97 (`research/phase01-local`) belongs to the separate local research session; inspect/coordinate before merging.
