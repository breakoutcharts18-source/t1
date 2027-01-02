# T1 Engineering Handover

**Branch:** `engineering/production-reliability`  
**Base (`main` / `origin/main`):** `a95845bd1b9a7a56b3f52add0ba19115e388569e`  
**Commit Chain:** `9994325` (V1 fixes) → `e8df16a` (V1 docs) → `375981d` (V2 fixes) → `42966b1` (V2 docs) → `5bac521` (V3 fixes) → `6f47ea0` (V3 docs/evidence) → **V4 atomic commits: Swing Lab DOM optimization, isolated V4 tooling/AME contract, and V4 reports/evidence (`2027-01-02`).**

---

## Deliverable Index

### V4 Production Release, Automation, Backend Prototype & AME Readiness (Latest)
- [`T1-ENGINEERING-V4-REPORT.html`](./T1-ENGINEERING-V4-REPORT.html) — Standalone HTML executive report generated directly from `evidence/v4/` JSONs
- [`T1-PRODUCTION-RELEASE-CANDIDATE.md`](./T1-PRODUCTION-RELEASE-CANDIDATE.md) — Diff proof (`0` protected-path edits), PR #70/#76 overlap, PR #97 untouched, draft PR description
- [`T1-AUTOMATION-RELIABILITY-REPORT.md`](./T1-AUTOMATION-RELIABILITY-REPORT.md) — Proven GitHub Actions `schedule` omissions (`start_lag=0s`), `53268067807` silent bug on `main`, free Cron Trigger design, `2022-03-07` recovery proof
- [`T1-LIVE-DATA-PROVIDER-AUDIT.md`](./T1-LIVE-DATA-PROVIDER-AUDIT.md) — Yahoo `1,876` 1m bar breakdown (`375×4+376`), Spark `114ms`, Groww `376` candles, proxy `400`, UA `429` caveat, 5-state freshness taxonomy
- [`T1-CLOUDFLARE-DEPLOYMENT-GUIDE.md`](./T1-CLOUDFLARE-DEPLOYMENT-GUIDE.md) — Dashboard + `wrangler` deploy steps, optional `GH_DISPATCH_TOKEN` least-privilege Cron Trigger, quotas, rollback
- [`T1-TELEGRAM-LIVE-VALIDATION-PLAN.md`](./T1-TELEGRAM-LIVE-VALIDATION-PLAN.md) — Mock-only proof (`liveTelegramCalls: 0`), public privacy rules, staged live validation plan, kill switch
- [`T1-PRIVATE-BACKEND-STAGING-REPORT.md`](./T1-PRIVATE-BACKEND-STAGING-REPORT.md) — Isolated projection prototype (`−92.5%` bytes, `0` leaked keys, `parity=true`), `market-health.json` weight leak finding, residual exposure & `localStorage` roadmap
- [`T1-AME-INTEGRATION-CONTRACT.json`](./T1-AME-INTEGRATION-CONTRACT.json) — Versioned `1.0.0` contract (12 schemas + provider-independent market data interface + `EXPERIMENTAL_UNCERTIFICATED` staging fixtures)
- [`T1-ROLLBACK-PLAN.md`](./T1-ROLLBACK-PLAN.md) — Exact rollback procedures for `main`/Pages, SW caches, Cloudflare Worker, `live-data`/`intraday-data`/`paper-data`, and Telegram
- [`T1-ENGINEERING-V4-EVIDENCE.zip`](./T1-ENGINEERING-V4-EVIDENCE.zip) — Bundled V4 evidence, screenshots, V3 summaries, git diff patch/stat (zero secrets or private trading records)
- [`evidence/v4/`](./evidence/v4/) — `release_gate.json`, `live_health_check.json`, `public_bundle_audit.json`, `browser_matrix_{before,after,full}.json`, `private_backend_prototype_report.json`, `bhavcopy_2022_03_07_recovery_proof.json`, `ops-dashboard.html`, `ops_health_summary.json`, `ops_incident_state.json`, screenshots

### V3, V2 & V1 Reference Deliverables
- V3: `T1-ENGINEERING-V3-REPORT.html`, `T1-STAGING-VALIDATION.html`, `T1-PRIVATE-BACKEND-MIGRATION-PLAN.md`, `T1-RELEASE-CHECKLIST.md`, `evidence/v3/`
- V2: `T1-PRODUCTION-READINESS.md`, `T1-ENGINEERING-FIX-LEDGER-V2.md`, `T1-SCREENER-PARITY-REPORT.md`, `T1-TELEGRAM-VALIDATION.md`, `T1-DATA-RELIABILITY-ARCHITECTURE.md`, `T1-SECURITY-AND-HOSTING-PLAN.md`, `T1-RELEASE-AND-ROLLBACK.md`
- V1: `T1_PRODUCTION_AUDIT.md`, `T1_ENGINEERING_FIX_LEDGER.md`, `T1_SCREENER_IMPLEMENTATION_MAP.md`, `T1_TELEGRAM_RELIABILITY_REPORT.md`, `T1_REGRESSION_RESULTS.md`

---

## Reusable Operational Tools
- `node scripts/release_gate.mjs --json evidence/v4/release_gate.json` — 14-step automated release gate
- `node scripts/check_public_bundle.mjs _site --json evidence/v4/public_bundle_audit.json` — Zero-secret / zero-private-source gate + 12-module burn-down counter
- `node scripts/health_check.mjs --live --json evidence/v4/live_health_check.json` — Live manifest/freshness/proxy monitor
- `node scripts/generate_ops_dashboard.mjs --telegram evidence/v3/telegram/validation_summary.json` — Standalone ops dashboard + 6h incident dedupe (no AI session needed)
- `node scripts/private_backend_prototype.mjs` — Isolated public projection builder + anti-reconstruction leak scanner
- `node --test scripts/test_yahoo_proxy.mjs` — Isolated Cloudflare Worker test harness (4/4 PASS)
- `node --test scripts/test_telegram_validation.mjs` — Isolated mocked Telegram suite (zero network calls)
- `python3 scripts/browser_matrix.py <siteDir> <outJson> [shotDir]` — 21-route × 2-viewport (`1280×720` & `390×844`) Playwright verifier

---

## Owner Approval Queue
1. **Push `engineering/production-reliability` & open draft PR** against `main` (`T1-PRODUCTION-RELEASE-CANDIDATE.md` contains ready-to-use PR description). Reconcile PR #70 and PR #76 on `eod_client.js` / `nse-pages.yml`. Check `action_required` gate on `nse-pages.yml` push runs (`53189708972`, `53185332248`).
2. **Deploy `workers/yahoo-proxy/worker.js`** on Cloudflare to replace legacy HTTP `400` proxy (`T1-CLOUDFLARE-DEPLOYMENT-GUIDE.md`).
3. **Optional Cron Trigger (`GH_DISPATCH_TOKEN`)** to cure GitHub Actions' `03:45–10:30 UTC` `schedule` omissions (`T1-AUTOMATION-RELIABILITY-REPORT.md`).
4. **Controlled live Telegram validation** (`T1-TELEGRAM-LIVE-VALIDATION-PLAN.md` — private test chat first, then optional public smoke notice).
5. **Research workspace handoff:** Share `evidence/v4/bhavcopy_2022_03_07_recovery_proof.json` (`1,653` EQ syms, 0 mismatches) and `T1-AME-INTEGRATION-CONTRACT.json`. Never touch `paper-data`, `live-data`, `intraday-data`, consumed `2024–2026` holdout, or PR #97 (`research/phase01-local`).
