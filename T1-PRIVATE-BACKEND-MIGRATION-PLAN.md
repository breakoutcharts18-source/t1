# T1 Private-Backend / Public-Frontend Migration Plan

**Status:** **Architecture & gate tooling prepared — NOT executed.** No repository visibility changed, no new repo created, no hosting migrated, no paid service purchased.  
**Goal:** Keep `https://breakoutcharts18-source.github.io/t1/` live and freely accessible while removing proprietary screener algorithms, weights, research protocols, and source files from public view — prioritizing **₹0 / free-tier infrastructure**.

---

## 1. Current Baseline vs Target Two-Repo Architecture

**Today (Single Public Repo):** `breakoutcharts18-source/t1` holds research (`alpha/`, `studies/`, `validation/`), backend scripts (`scripts/*.py`, `scripts/three_bo.cjs`), `paper-data`, and unminified browser bundles (`3.11 MB` across `app-core` + 6 chunks containing 13 proprietary scoring/strategy modules — see `evidence/v3/public_bundle_audit.json`).

**Target (Two-Repo Static-Output Split — ₹0/month):**

```
┌─────────────────────────────────────────┐     ┌────────────────────────────────────────┐
│  PRIVATE REPO: breakoutcharts18/t1-core │     │  PUBLIC REPO: breakoutcharts18/t1      │
│  (Source code, IP, research, CI, secrets)│     │  (Existing public GitHub Pages URL!)   │
├─────────────────────────────────────────┤     ├────────────────────────────────────────┤
│  • alpha/, studies/, validation/        │     │  • index.html + hashed UI-only assets  │
│  • scripts/*.py, scripts/three_bo.cjs   │     │  • sw.js, manifest, icons, fonts       │
│  • All 13 proprietary engine modules    │────►│  • Sanitized output JSONs ONLY:        │
│  • GitHub Actions CI + secrets          │push │    eod/{radar,swinglab,3bo,scan,       │
│  • paper-data (private encrypted branch)│dist │      groups,breadth,market-health}.json│
│  • local-companion/market-lab/          │only │    data/{daily_picks,data-quality}.json│
│  • workers/yahoo-proxy/                 │     │    (NO weights, formulas, or raw code) │
└─────────────────────────────────────────┘     └────────────────────────────────────────┘
         ▲
         │ workflow_dispatch (free cron)
┌────────┴────────────────────────────────┐
│  CLOUDFLARE WORKER (Free Tier — ₹0/mo)  │
│  • /health, /?symbol=..., /spark?...    │
│  • Optional scheduled() Cron Trigger    │
└─────────────────────────────────────────┘
```

> **Why this preserves the exact public URL:** GitHub Pages Free tier allows public hosting on `breakoutcharts18-source.github.io/t1/` from the existing public `t1` repository. Only the *build inputs and source code* move into private `t1-core`. Public users see zero URL change, zero downtime, and zero login friction!

---

## 2. Exact File-by-File Split (Move Out of Browser JS)

| Proprietary Module (`scripts/check_public_bundle.mjs` tracks all 13) | Move To | Sanitized Public JSON Contract Exposed to UI |
|---|---|---|
| `aplus_screener.js` | Private CI (`t1-core`) | `eod/aplus-output.json`: `{symbol, stage, tier, scoreBand, eligible, pivot, stop, rvol, rs, flags[]}` (no `SCORE_WEIGHTS` or internal sub-scores) |
| `intelligence_engine.js` | Private CI | `eod/intelligence-output.json`: `{symbol, compositeBand, rankPct, summaryTag}` |
| `core/indicators.js` (VCP/tight/power-play rules) | Split: keep standard SMA/EMA/RSI/ATR/charting client-side; move proprietary VCP/RS/power-play rules to private CI | Flags `{vcp, tight, dry, power, pivot, rs}` already emitted in `eod/radar.json` |
| `regime_engine.js` | Private CI | `data/daily_picks.json` `market_regime` `{label, exposureCapPct, maxSlots, stance}` (omit internal breadth thresholds) |
| `market_health_engine.js` | Private CI | `eod/market-health.json` `{healthScore, posture, benchmarkContext, coverage}` (already built in CI!) |
| `red_flags.js` | Private CI | `data/red-flags-output.json`: `{symbol, level, reasonLabels[]}` (omit `SEV_WEIGHT` & regexes) |
| `false_breakout_engine.js` | Private CI | `eod/false-breakout-output.json`: `{symbol, riskBand, topFlags[]}` (omit logistic weights) |
| `lab_costs.js` & `entry_monitor.js` | Private CI / server | `eod/monitor-output.json`: `{alphaItems, swingItems, labBooks}` (standard brokerage calculator stays optional client-side) |
| `intraday_engine.js` | Private CI (`intraday.yml`) | `intraday-data/intraday.json` `{date, levels, rows}` (omit pivot/Camarilla formulas from JS bundle) |
| `genesis_2x.js` | Private CI | `eod/genesis-output.json`: `{symbol, tier, scoreBand, excludedReason}` |
| `swing_lab_engine.js` | Private CI | `eod/swinglab.json` (already precomputed in CI for EOD! Remove raw strategy definitions & `runLab` engine from public JS) |
| `validation/entries.cjs:66-108` (`forward_matches.js`) | Private CI | Aggregate outcomes & one-way hashes only (remove raw sliced `triggers()`/`measure()` code from `chunk-chart`) |
| `alpha/reports/{discovery_summary,analogues_index}.json` | Private repo only (owner decision) | Publish only executive summary KPIs if desired; keep full ablation tables & protocol JSONs private |

**Remains Public (UI-Only, Thin Client):** `index.html`, `sw.js`, CSS, `chart.js` (native canvas candlestick renderer + standard MA/volume/drawings), `upgrade_shell.js`, `eod_client.js`, `live_overlay.js`, `watchlist_view.js`, `portfolio_desk.js` (localStorage user positions), `ui/paper/` (client-side WebCrypto decryption of user's own `ledger.bin`), and view components rendering precomputed JSON tables.

---

## 3. Infrastructure Cost Comparison

| Component | Free Option (Recommended) | Cost | Paid Upgrade Trigger |
|---|---|---|---|
| Public static UI hosting | GitHub Pages (`breakoutcharts18-source/t1`) | **₹0/mo** | Only if bandwidth >100 GB/mo (use Cloudflare Pages free tier instead!) |
| Private CI + compute + secrets | Private GitHub repo (`t1-core`) | **₹0/mo** (2,000 CI min/mo free) | Upgrade GitHub Pro (~$4/mo) only if monthly CI minutes exceed 2,000 |
| Edge proxy + free cron dispatcher | Cloudflare Workers (`workers/yahoo-proxy/worker.js`) | **₹0/mo** (100k req/day, 5 crons) | Workers Paid ($5/mo) only if traffic exceeds 100k req/day |
| Sanitized data JSON storage | Public Pages `eod/` + `data/` (or Cloudflare R2 free 10 GB) | **₹0/mo** | R2/S3 only if historical shard archive exceeds 1 GB repo limit |
| Dynamic private API (Phase 3 optional) | Cloudflare Workers / Google Cloud Run (free tier) | **₹0/mo** initially | Only if adding multi-user auth or custom server-side weight sliders |

*(Note: Move `live-fundamentals.json` [18.2 MB raw] and `fii-ownership.json` [10.2 MB raw] to per-symbol shards or Cloudflare R2 if repo size grows; our V2 `no-cache` change already cuts repeat transfer via HTTP `304`.)*

---

## 4. Phased Zero-Downtime Migration Steps (Execute Only After Owner Approval)

1. **Phase 0 — Immediate Gate (Done in V3):** Run `node scripts/check_public_bundle.mjs _site` on every PR so **zero** forbidden files/secrets enter `_site/` and track exact burn-down of `phase2ProprietaryModulesInClientJs` (13 modules today).
2. **Phase 1 — Create Private `t1-core` & Mirror CI:** Create private repo, copy full source + history, configure `T1_PAPER_KEY` / `T1_PAPER_BOT_TOKEN` + a scoped deploy key (`DEPLOY_PUBLIC_KEY`) granting write access **only** to public `t1` `gh-pages`/Pages branch. Keep `t1` serving normally while verifying `t1-core` builds identical `_site/` in dry-run mode.
3. **Phase 2 — Precompute & Strip the 13 Modules:** One module at a time (starting with `swing_lab_engine.js`, `market_health_engine.js`, `aplus_screener.js`, `genesis_2x.js`, `false_breakout_engine.js`), add CI snapshot emission → switch UI view to read the sanitized JSON → remove engine JS from `build_app.mjs` → minify remaining UI bundle with `esbuild`. Confirm `phase2ProprietaryModulesInClientJs` drops `13 → 0`!
4. **Phase 3 — Cut Over Pages Publishing + Retire Source on Public Repo:** Point `t1-core` CI publish step at public `t1` (using `actions/upload-pages-artifact` or orphan `gh-pages` branch holding *only* built `_site/`). Archive old public source branches only after 2 weeks of clean green deploys! Note: existing public commits remain cached externally — rotate any sensitive workflows/notes if ever needed (already confirmed **0 live secrets** in history).
5. **Phase 4 — Optional Thin API (Only If Needed):** Stand up a private Cloudflare Worker / Cloud Run endpoint behind CORS + Turnstile + rate limiting if users ever need live custom screening weights without exposing formulas.

## 5. Rollback During Migration

- Until Phase 3 cutover completes, `breakoutcharts18-source/t1` `main` remains 100% self-contained and deployable with zero dependency on `t1-core`.
- After cutover, if any thin-UI chunk breaks, re-deploy the prior commit of public `t1` Pages artifact in < 2 minutes (`gh-pages` single-commit rollback or re-run previous workflow).
- Keep `paper-data` schema unchanged (`schema: 1`) so moving `paper.yml` to `t1-core` preserves every historical receipt seamlessly.
