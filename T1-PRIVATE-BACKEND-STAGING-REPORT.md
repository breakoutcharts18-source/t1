# T1 Private Backend Staging Report — Engineering V4

**Date:** 2027-01-02  
**Prototype Script:** `scripts/private_backend_prototype.mjs` (completely isolated — does **not** alter `scripts/build_app.mjs`, production bundles, workflows, or repository visibility)  
**Machine Report:** `evidence/v4/private_backend_prototype_report.json`

---

## 1. Current Public Exposure (Honest Baseline)

A clean secret scan (`secretHits: []`) does **not** protect proprietary strategy IP:

1. **Client-side JS bundles (`evidence/v4/public_bundle_audit.json`):** `12` direct proprietary modules remain bundled in `_site/assets/` (`aplus_screener.js`, `intelligence_engine.js`, `core/indicators.js`, `regime_engine.js`, `market_health_engine.js`, `red_flags.js`, `false_breakout_engine.js`, `lab_costs.js`, `entry_monitor.js`, `genesis_2x.js`, `intraday_engine.js`, `swing_lab_engine.js`) plus embedded `forward_matches.js`.
2. **Public JSON payload leakage (newly quantified in V4!):**
   - `radar.json` (`2,541,342 B`) exposes **`10,236` raw feature field occurrences** (`seed`, `pull`, `three`, `coil`, `dryRatio`, `squeeze`).
   - `swinglab.json` (`2,877,625 B`) exposes `profiles`, `funnel`, `lossBreakdown`, `earlyFailComparison`, and `comboCurves`.
   - `market-health.json` (`9,132 B`) directly exposes exact composite formula rules & weights: `weights: { breadth: 0.6, sectorStrength: 0.2, sectorRotation: 0.2 }`, `minimumAvailableWeight: 0.6`, `contribution: 20.4`, `postureBands`, and prose formula definitions (`"Share of sectors with average balanced RS rating ≥60."`).

---

## 2. Isolated Staging Prototype Results

Executed `node scripts/private_backend_prototype.mjs` against live public snapshots (`radar.json`, `swinglab.json`, `market-health.json`, `data/daily_picks.json`):

| Artifact | Source Bytes | Projected Bytes | Size Reduction | Source Leak Hits | Projected Leak Hits | Parity Check |
|---|---:|---:|---:|---:|---:|:---:|
| `radar.json` → `public-radar.json` | `2,541,342` | `350,765` | **−86.2%** | `10,236` | **`0`** | `true` (1,863 rows, latest & version match) |
| `swinglab.json` → `public-swinglab.json` | `2,877,625` | `57,027` | **−98.0%** | `5` | **`0`** | `true` (forming, signals, leaderboard, openTrades, latest match) |
| `market-health.json` → `public-market-health.json` | `9,132` | `1,032` | **−88.7%** | `12` | **`0`** | `true` (score, posture, latest match) |
| `daily_picks.json` → `public-daily-picks.json` | `56,022` | `923` | **−98.4%** | `0` | **`0`** | `true` (session & emerging count match) |
| **TOTAL** | **`5,484,121` (5.23 MB)** | **`409,747` (0.39 MB)** | **−92.5%** | **`10,253`** | **`0`** | **`gatePassed = true`** |

---

## 3. Honest Residual Exposure & UI Trade-Offs

1. **Trade-offs in stripped projections:** `public-swinglab.json` omits `comboCurves`, `profiles`, `funnel`, `lossBreakdown`, `earlyFailComparison`, and full `closedTrades` history. The public frontend must either render summary tables only or serve aggregate pre-rendered PNG/SVG summaries from the private backend.
2. **Residual inference risk:** Even with zero formula keys or raw feature dicts, repeated historical `(symbol, date, setupTag, pivot, stop)` observations over hundreds of sessions still allow statistical reverse-engineering approximations (an inherent property of publishing trade signals). Mitigation: keep exact factor weights, rejected-candidate scores, internal rules, and uncertified research metrics private.
3. **Why not mixed into V4 Reliability RC:** Migrating the live frontend away from those 12 client-side JS modules and changing JSON contracts is a multi-week Phase 2 architecture migration. Keeping it isolated preserves a clean, safe reliability release now.

---

## 4. Recommended Two-Repository Architecture (Zero Extra Hosting Cost)

1. **`t1-private` (Private GitHub repo — requires owner approval to create):**
   - Hosts all 12 proprietary JS/Python engines, research databases, `paper-data`, credentials, and `private_backend_prototype.mjs` projection generator.
   - Runs scheduled compute (GitHub Actions private minutes / free Cloudflare Cron Trigger dispatch).
2. **`t1` / GitHub Pages (Public read-only terminal — keeps `https://breakoutcharts18-source.github.io/t1/` URL intact):**
   - Receives **only** sanitized `public-*.json` + UI shell JS/CSS via deploy key / signed commit push.
   - Zero proprietary engines, zero raw feature dicts, zero weights, zero secrets.
3. **Client `localStorage` → IndexedDB v2 migration note:**
   - Currently `breakouts-server-radar-v1` uses `2,541,342 B` of the ~5 MB `localStorage` quota (87% of peak `2.91 MB`) because `eod_client.js` requires synchronous `window.__t1HasCachedServerEod=()=>!!stored()` on boot (`test_eod_client_sync_level.cjs`).
   - Switching to `public-radar.json` (`350,765 B`, −86.2%) immediately drops `localStorage` usage from **`2.91 MB` → `~0.71 MB`**, eliminating urgent IndexedDB migration pressure while keeping synchronous boot! For multi-year caches (`market-sector-reference-v1` `249 KB`, `bc-live-yahoo-snap-v1` `111 KB`), IndexedDB remains the clean Phase 2 upgrade.
