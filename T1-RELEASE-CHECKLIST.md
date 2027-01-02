# T1 Staging & Production Release Checklist

**Target Branch:** `engineering/production-reliability` → Draft PR → `main` (owner approval required)  
**Automated Gate Command:** `node scripts/release_gate.mjs --json evidence/v3/release_gate.json`  
**Automated Health Monitor:** `node scripts/health_check.mjs --live --json evidence/v3/live_health_check.json`

---

## 1. Mandatory Pre-Merge Release Gates

- [ ] **Clean branch isolation:** `main` untouched; PR #97 (`research/phase01-local`), `data/edge-history.json`, `alpha/reports/*`, `studies/*`, and `validation/*` untouched.
- [ ] **Single-command gate green:** `node scripts/release_gate.mjs` exits `0` (`build_eod`, `check_public_bundle`, `test_yahoo_proxy`, `test_telegram_validation`, `test_paper`, `test_intraday`, `test_production_reliability_js`, `test_upgrade/sw_cache/terminal_polish`, `test_production_reliability_py`, `test_fetch_live_yahoo`, `test_nse_health`, `test_production_data_audit`, `test_radar_sources`, `paper_probe_readonly`).
- [ ] **Public bundle security & IP gate:** `node scripts/check_public_bundle.mjs _site` exits `0` (`forbiddenHits=0`, `secretHits=0`, `placeholderHits=0`).
- [ ] **HTML & E2E smoke gate (CI `nse-pages.yml`):** `scripts/audit_production_html.py _site/index.html` exits `0` (`index.html < 100 KB`, zero inline monoliths) AND `scripts/e2e_smoke.py _site` exits `0` (zero console errors, zero same-origin 4xx/5xx, desktop + mobile overflow checks).
- [ ] **Isolated UI checks:** `scripts/test_paper_ui.py` (`390` & `1280`) and `scripts/test_terminal_ui.py` (`390` & `1440`) exit `0`.
- [ ] **Isolated Telegram check:** `scripts/test_telegram_validation.mjs` (4/4) & `scripts/test_paper.mjs` (33/33) pass; **zero** live Telegram test sends executed.
- [ ] **Full EOD suite with `duckdb`:** `scripts/test_eod.py` passes inside venv with `duckdb==1.4.3`.
- [ ] **Zero strategy changes:** No threshold/formula changes shipped without explicit approval logged in `T1-SCREENER-PARITY-REPORT.md`.

---

## 2. Deployment & Promotion Steps (Owner Approved Only)

1. Push branch: `git push -u origin engineering/production-reliability`
2. Open draft PR: `gh pr create --draft --base main --head engineering/production-reliability --title "T1 Engineering V3: reliability, proxy harness, Telegram BUY fix, mobile & release gates"`
3. Confirm GitHub Actions PR checks (`nse-pages.yml`, `paper.yml verify`, `intraday.yml verify`) are green (note: PR runs **do not** deploy to Pages or send Telegram messages).
4. Review and merge PR → `main` deploys Pages automatically (~3 min).
5. Deploy `workers/yahoo-proxy/worker.js` to Cloudflare Dashboard → `yahoo-proxy` (replaces legacy HTTP 400 script). Verify `GET https://yahoo-proxy.breakoutcharts18.workers.dev/health` returns JSON `{"ok":true,...}`.
6. *(Optional)* Add Cloudflare Worker Cron Trigger (`*/5 * * * *`) + Worker secret `GH_DISPATCH_TOKEN` (fine-grained PAT: `Actions: Read & write` only on `breakoutcharts18-source/t1`) to eliminate GitHub Actions morning cron starvation.

---

## 3. Post-Deploy Verification & Ongoing Monitoring Thresholds

Run `node scripts/health_check.mjs --live --fail-on-degraded` ~5 minutes post-merge:

| Endpoint / Signal | Healthy SLA | Degraded / Alert Threshold | Owner Action |
|---|---|---|---|
| `eod/radar.json` | Matches expected IST session (`age <= 96h` incl. weekends) | Missing or lags expected session > 1 trading day | Check `eod-auto-sync.yml` + `nse-pages.yml` logs |
| `eod/swinglab.json` / `daily_picks.json` / `nse-health.json` | Same session date as `radar.json`, `FRESH` / `available` | Session mismatch or `STALE` | Re-dispatch `nse-pages.yml` |
| `data/data-quality.json` | Includes `live_quotes` & `intraday_scans` keys | Missing either key, or `stale > 0` / `unavailable > 0` | Inspect listed dataset error |
| `live-data/live-quotes.json` | `age <= 24h` (during active market week) | `age > 24h` or `outcome=provider_failed` | Trigger `live-quotes.yml` or check Cloudflare Cron Trigger |
| `intraday-data/intraday.json` | Matches latest trading session (`rows > 0`) | Lags `radar.json` | Check `intraday.yml` + Yahoo/Groww probe |
| `yahoo-proxy /health` | HTTP `200`, JSON `{"ok":true,...}` | HTTP `400`/`5xx` | Redeploy `workers/yahoo-proxy/worker.js` |
| Telegram `paper.yml` logs | `unknown=0` in `Delivery counts:` | `::warning::` (`unknown > 0`) | Inspect private `#paper` UI before manually resending |

---

## 4. Rollback Runbook (RTO < 5 Minutes, Zero Data Loss)

1. **Revert `main`:** `git checkout main && git revert --no-commit <merge-sha> && git commit -m "Rollback V3 release" && git push origin main` (auto-rebuilds Pages in ~3 min).
2. **Worker rollback:** Cloudflare Dashboard → Workers → `yahoo-proxy` → Deployments → Rollback (or toggle off Worker mode in T1 `DELAYED` pill).
3. **Never delete `paper-data`, `live-data`, or `intraday-data`:** All V2/V3 schema additions are backward-compatible (`schema: 1`, additive fields only).
4. **Browser cache self-heal:** `sw.js` precache hash rotates automatically on rebuild; `pruneOldChartCaches()` removes orphaned daily buckets safely.
