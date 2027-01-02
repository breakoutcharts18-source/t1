# T1 Staging Release Readiness & Rollback Plan

**Branch:** `engineering/production-reliability`  
**Base Commit (`main` / `origin/main`):** `a95845bd1b9a7a56b3f52add0ba19115e388569e`  
**Prior Engineering Commits:** `9994325`, `e8df16a`  
**Deployment Status:** **STAGED LOCALLY ONLY — NOT pushed, NO PR opened, NOT merged, NOT deployed.**

---

## 1. Pre-Release Compatibility Verification

- **Production data contracts preserved:** Zero breaking schema changes to `radar.json`, `swinglab.json`, `daily_picks.json`, `live-quotes.json`, `intraday.json`, `3bo.json`, `paper-data` (`ledger.bin`), or `data-quality.json`. New fields (`delayCaveat`, `filteredOpenCount`, `stale` in `benchmarkContext`, `live_quotes`/`intraday_scans` in `data-quality.json`) are strictly additive.
- **Parallel research isolation intact:** Zero changes to `data/edge-history.json`, `alpha/reports/*`, `studies/*`, `validation/*`, `T1-CONTROL.bat`, `T1-RESEARCH.md`, or PR #97 (`research/phase01-local`).
- **Build verification (`eod` & `personal`):**
  - `node scripts/build_app.mjs` (`eod`): `index.html = 13,720 B` (< 100 KB budget), `css=./assets/app.7fb53c03d8.css`, `core=./assets/app-core.ce1a870fc5.js`, all 6 lazy chunks built cleanly.
  - `scripts/audit_production_html.py`: **PASS**.
- **Workflow safety:** No-tab sanity check passed across all 7 `.github/workflows/*.yml` files; `live-quotes.yml`, `nse-pages.yml`, and `eod-auto-sync.yml` changes preserve existing Pages deploy path and single-commit orphan `live-data` publishing.
- **Note on external `e2e_smoke.py`:** Passed `#today`, `#hub`, `#alpha`, `#swinglab`, `#3bo` (`10/10` all, `1/1` pro), `#portfolio`, `#alerts`, `#briefing`, `#compare`, `#scan`, `Cmd+K`, desktop `1280×720`, and mobile `390×844` functional/overflow assertions; remaining 404s in local offline test were strictly for optional un-fetched JSONs (`fpi-sectors.json`, `fii-dii-activity.json`, `concall-index.json`, `research-health.json`, and individual chart shards). Real CI (`nse-pages.yml`) generates those before running `e2e_smoke.py`.

---

## 2. Step-by-Step Staging & Production Promotion (Owner Approved Only)

```bash
# 1. Push engineering branch (only when authorized)
git push -u origin engineering/production-reliability

# 2. Open DRAFT PR for review & CI checks (does NOT deploy to Pages!)
gh pr create --draft \
  --base main \
  --head engineering/production-reliability \
  --title "Production reliability, Telegram BUY fix, data observability & mobile hardening" \
  --body "See T1-PRODUCTION-READINESS.md, T1-ENGINEERING-FIX-LEDGER-V2.md, and T1-RELEASE-AND-ROLLBACK.md."

# 3. Verify PR checks pass:
#    - nse-pages.yml (test + build + audit_production_html + e2e_smoke, NO deploy on PR!)
#    - paper.yml verify (test_paper + test_intraday + --probe + test_paper_ui)
#    - intraday.yml verify (test_intraday)

# 4. After owner approval ONLY: merge PR -> triggers Pages deploy to main.
# 5. Post-deploy checks (~3 min after merge):
#    a) curl -s https://breakoutcharts18-source.github.io/t1/data/data-quality.json | jq '{overall_status,healthy,partial,stale,unavailable,lq:.datasets.live_quotes.status,id:.datasets.intraday_scans.status}'
#    b) Trigger eod-auto-sync.yml manually and confirm exit 0 (no JSONDecodeError).
#    c) Trigger live-quotes.yml manually (force=true) and confirm outcome=published & delayedMinutes=delayed.
#    d) (Optional, Cloudflare Dashboard) Deploy workers/yahoo-proxy/worker.js and verify /health returns {"ok":true,...}.
```

---

## 3. Rollback Procedure (Zero Data Loss)

Because `paper-data`, `live-data`, and `intraday-data` are separate branches and schema changes are additive, rollback is fast and safe:

1. **Instant code rollback on `main`:**
   ```bash
   git checkout main
   git revert --no-commit <merge-commit-sha>
   git commit -m "Rollback engineering/production-reliability release"
   git push origin main
   ```
   GitHub Actions `nse-pages.yml` automatically rebuilds and redeploys the previous `main` bundle in ~3 minutes.
2. **Pages-only fast fallback (if CI is delayed):** Re-run the last known-good `NSE health and Pages` workflow run prior to the merge (`a95845b`).
3. **Cloudflare Worker rollback:** In Cloudflare Dashboard → Workers → `yahoo-proxy` → Deployments → **Rollback** to prior version (or leave T1's client toggle off so T1 uses `live-data`).
4. **Telegram / `paper-data` safety:** **Never** delete or force-reset `paper-data`. Reverting `scripts/paper/*.mjs` is 100% backward-compatible because `ledger.bin` schema (`schema: 1`) was not altered.
5. **Browser cache recovery:** `sw.js` version hash updates automatically on rebuild; users automatically drop old precaches on next navigation.

---

## 4. Pre-Existing Failing Tests Outside This Release (Not Weakened)

- `scripts/test_radar_sources.py` — fails on `main` (`AttributeError: module 'nse_health' has no attribute 'urllib'`) because `nse_health.py` v5.0 retired direct archive hashing. (Also causes `scripts/test_eod.py` to stop at step 2.)
- `scripts/test_nse_ingest.py` — fails intentionally due to `FIX-23` explicit retirement `RuntimeError` for legacy NSE MCP ingestion.
- `scripts/test_phd_brsr_dataset.cjs` — skipped when no external BRSR fixture path argument is supplied.
