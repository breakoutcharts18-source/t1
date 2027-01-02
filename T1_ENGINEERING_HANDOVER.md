# T1 Engineering Handover

**Branch:** `engineering/production-reliability`  
**Base (`main` / `origin/main`):** `a95845bd1b9a7a56b3f52add0ba19115e388569e`  
**Commit Chain:** `9994325` (V1 fixes) → `e8df16a` (V1 docs) → `375981d` (V2 fixes) → `42966b1` (V2 docs) → **V3 staging, Worker harness, intraday 429 root-cause fix, retired tests, release gates & HTML reports** (`2027-01-02`).

---

## Deliverable Index

### V3 Operational Certification & Staging Deliverables (Latest)
- [`T1-ENGINEERING-V3-REPORT.html`](./T1-ENGINEERING-V3-REPORT.html) — Executive standalone HTML report covering V3 diagnostics, fixes, security, architecture, and blockers
- [`T1-STAGING-VALIDATION.html`](./T1-STAGING-VALIDATION.html) — Standalone HTML staging validation dashboard (21×2 desktop/mobile matrix, release gate, live health, Telegram PNG proofs)
- [`T1-PRIVATE-BACKEND-MIGRATION-PLAN.md`](./T1-PRIVATE-BACKEND-MIGRATION-PLAN.md) — ₹0/mo two-repo private-CI / public-UI architecture preserving `https://breakoutcharts18-source.github.io/t1/`
- [`T1-RELEASE-CHECKLIST.md`](./T1-RELEASE-CHECKLIST.md) — Mandatory gates, deployment steps, monitoring SLAs, and `<5 min` rollback runbook
- [`evidence/v3/`](./evidence/v3/) — Machine-readable JSON evidence (`release_gate.json`, `live_health_check.json`, `public_bundle_audit.json`, `browser_matrix.json`, `upstream_diagnostics.json`, `telegram/validation_summary.json`, sample isolated PNGs)

### V2 & V1 Reference Deliverables
- `T1-PRODUCTION-READINESS.md`, `T1-ENGINEERING-FIX-LEDGER-V2.md`, `T1-SCREENER-PARITY-REPORT.md`, `T1-TELEGRAM-VALIDATION.md`, `T1-DATA-RELIABILITY-ARCHITECTURE.md`, `T1-SECURITY-AND-HOSTING-PLAN.md`, `T1-RELEASE-AND-ROLLBACK.md`
- V1 baseline: `T1_PRODUCTION_AUDIT.md`, `T1_ENGINEERING_FIX_LEDGER.md`, `T1_SCREENER_IMPLEMENTATION_MAP.md`, `T1_TELEGRAM_RELIABILITY_REPORT.md`, `T1_REGRESSION_RESULTS.md`

---

## Reusable Operational Tools Added in V3
- `node scripts/release_gate.mjs --json evidence/v3/release_gate.json` — 14-step automated release gate
- `node scripts/check_public_bundle.mjs _site --json evidence/v3/public_bundle_audit.json` — Zero-secret / zero-private-source gate + 12-module Phase 2 burn-down counter
- `node scripts/health_check.mjs --live --json evidence/v3/live_health_check.json --fail-on-degraded` — Live manifest/freshness/proxy monitor
- `node --test scripts/test_yahoo_proxy.mjs` — Isolated Cloudflare Worker test harness (HTTP + optional `scheduled()` cron dispatcher)
- `node --test scripts/test_telegram_validation.mjs` — Isolated mocked Telegram suite (zero network calls)
- `python3 scripts/browser_matrix.py <siteDir> <outJson> [shotDir]` — 21-route × 2-viewport (`1280×720` & `390×844`) Playwright verifier
- `scripts/retired/` — Formally retired obsolete tests (`test_nse_ingest.py` + `README.md`)

---

## Owner Action Queue (Only Items Requiring External Auth / Approval)
1. **Push & open draft PR** (`engineering/production-reliability` → `main`), verify PR CI checks, merge to deploy (`T1-RELEASE-CHECKLIST.md`).
2. **Deploy `workers/yahoo-proxy/worker.js`** on Cloudflare Dashboard (replaces legacy HTTP `400` Worker) and optionally attach a `*/5 * * * *` Cron Trigger with scoped `GH_DISPATCH_TOKEN` secret to eliminate GitHub Actions morning cron starvation.
3. **Resolve `edge-history.yml` missing `2022-03-07` bhavcopy** (supply verified archive file or approve research-agent unavailable handling).
4. **Decide Phase 2 private-backend migration** (`T1-PRIVATE-BACKEND-MIGRATION-PLAN.md`) and **strategy parity questions** (`T1-SCREENER-PARITY-REPORT.md` §9).
5. **Never touch or delete `paper-data`, `live-data`, or `intraday-data`**, and do not merge PR #97 (`research/phase01-local`) without coordinating with the local research session.
