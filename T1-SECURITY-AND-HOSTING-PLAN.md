# T1 Security, IP Protection & Hosting Architecture Plan

**Branch:** `engineering/production-reliability`  
**Audit Date:** 2027-01-02  
**Action Guarantee:** **Zero** repository visibility changes, hosting migrations, secret rotations, or destructive history rewrites were performed.

---

## 1. Secrets & Credentials Scan Results (Working Tree + All 52 Commits)

| Check | Result |
|---|---|
| GitHub PATs (`gh[pousr]_`, `github_pat_`) | **0 found** |
| Cloud / API keys (`AKIA`/`ASIA`/`AIza`/`sk-`/`xox`/`pk_live_`/`sk_live_`) | **0 found** |
| Private keys (`-----BEGIN ... PRIVATE KEY-----`) | **0 found** |
| Telegram bot tokens / live chat or channel IDs (`-100...`) | **0 found** (only `@DemoNews` / `@T1DemoBot` test mocks) |
| 43-char `T1_PAPER_KEY` secrets | **0 found** |
| Personal filesystem paths (`/Users/...`, `/home/...`, `C:\Users\...`) | **0 found** |
| Personal commit emails (public git metadata) | **Low:** non-noreply Gmail addresses appear in git history (`t***@gmail.com`, `b***@gmail.com` — redacted). Use GitHub noreply email going forward |
| `live-quotes.yml` token in git remote URL | **Fixed in V2:** replaced URL-embedded `${{ github.token }}` with `http.https://github.com/.extraheader` + moved expressions to `env:` |
| Root `.gitignore` gaps | **Fixed in V2:** added `.env`, `.env.*`, `*.pem`, `*.key`, `settings.json`, `secrets.json`, `_review/`, `_sources/` |

---

## 2. Client-Side Algorithm & IP Exposure Inventory

Because `scripts/build_app.mjs` concatenates **raw unminified JS** (no minifier, no tree-shaking, ~3.11 MB across 103 references) AND the GitHub repository itself is **public**, the following proprietary logic is currently publicly readable:

| Module | Bundle | Exposed Logic / Weights / Thresholds |
|---|---|---|
| `scripts/aplus_screener.js` | `app-core` | Complete A+ eligibility, 100-pt `SCORE_WEIGHTS` (20/15/15/20/10/20), base detection, 7 stages |
| `scripts/intelligence_engine.js` | `app-core` | 12-factor `DEFAULT_WEIGHTS` |
| `scripts/core/indicators.js` | `app-core` | RS formula (`0.5/0.3/0.2`), VCP/tight/power-play/liquidity rules |
| `scripts/regime_engine.js` | `app-core` | 1:1 port of `alpha/daily_picker.py` `classify_adaptive_regime()` & exposure caps |
| `scripts/market_health_engine.js` | `app-core` | Composite weights (`0.60/0.20/0.20`) & posture bands (`45/60/75`) |
| `scripts/red_flags.js` | `app-core` | `SEV_WEIGHT` (`40/22/9`), pledge/D-E/PE/margin cutoffs, forensic keyword regex |
| `scripts/false_breakout_engine.js` | `app-core` | 14 failure factors & logistic OOS calibration engine |
| `scripts/lab_costs.js` & `entry_monitor.js` | `app-core` | Delivery cost model, tiered slippage (`5/12/25 bps`), `DEFAULT_MAX_CHASE_PCT=3.0` |
| `scripts/intraday_engine.js` | `chunk-intraday` | Pivot/R1/S1/Camarilla multipliers, `daySum`/`weekSum`, Wilder Supertrend rules |
| `scripts/genesis_2x.js` | `chunk-discovery` | 5-pillar weights (`30/25/20/15/10`), `hardExclude`, `39.9` score cap |
| `scripts/swing_lab_engine.js` | `chunk-quant` | All 23 swing strategies, exits, `vcp\|rr3_40` rules |
| `validation/entries.cjs:66-108` | `chunk-chart` | Forward trigger/retest rules sliced into `forward_matches.js` |
| `alpha/*.py`, `studies/*`, `scripts/three_bo.cjs`, `alpha/reports/*`, `T1_*.md` | Repo-only (public repo!) | Full research protocols, `discovery_summary.json`, `analogues_index.json`, `daily_picks.json`, exact screener docs |

*(Also verify third-party redistribution terms for `data/company-metrics-baseline.json`, tagged `"MCapital third-party baseline; not NSE-verified"`.)*

---

## 3. Infrastructure & Application Security Findings

| Component | Severity | Finding | Status |
|---|---|---|---|
| `workers/yahoo-proxy/worker.js` | **High** | Unauthenticated open proxy; arbitrary `^` global indices; non-canonical `/` cache-busting DoS; raw `err.message`; missing `nosniff`; uncached errors | **Code fixed in V2** (canonical `/` cache key, 5-index Indian allowlist, `nosniff`, sanitized errors, 20–60s negative cache, retry backoff). Owner must **deploy** + add Cloudflare Rate Limiting rule / Turnstile if exposed publicly |
| `local-companion/market-lab/lab/prices.py:226` | **High** | OAuth `state` CSRF verification skipped for Zerodha, Shoonya, and Flattrade (only Fyers/Paytm verified); `token_urlsafe(12)` (96-bit) | **Open (requires owner broker-flow testing)** — bind session nonce/cookie + bump to `token_urlsafe(32)` |
| `local-companion/market-lab/lab/prices.py:24-81` | **High (Win) / Med (POSIX)** | Broker API secrets, passwords, MPINs, TOTP seeds stored in plaintext JSON (`0o600` has no effect on Windows) | **Open** — recommend OS `keyring` / Windows DPAPI |
| `local-companion/market-lab/app.py` | **Medium** | Missing `X-Content-Type-Options`/`X-Frame-Options`, un-lowercased `Host` in `broker_callback`, missing symbol regex on `/api/sm/chart`, `/api/sm/quote`, `/api/stock`; Dhan PIN/TOTP in query string (`brokers.py:421`); pickle caches | **Headers, Host lowercase, & 3 symbol routes fixed in V2**; remaining `/api/sm/replay`, exception redaction, & pickle→JSON/parquet noted |
| `.github/workflows/*.yml` | **Medium** | Mutable action tags (`@v7` vs 40-char SHAs); unpinned 3rd-party data repos (`ref: main` in `nse-pages.yml` & `validate-radar.yml`); `intraday.yml` co-locates external fetch & Telegram secrets; `nse-pages.yml` omits `persist-credentials: false` | **`persist-credentials: false` & `live-quotes.yml` hardening fixed in V2**; SHA-pinning & job split documented as next hardening pass |
| `paper-data` branch (public) | **Low–Med** | Strong crypto (`AES-256-GCM`, HKDF-SHA256, fresh 12B IV, strict CSP, `textContent`-only DOM), but public branch leaks commit timing/ciphertext size & lacks forward secrecy if `T1_PAPER_KEY` ever leaks | Keep encrypted key offline; rotate if ever exposed (or move ledger to private repo / R2) |

---

## 4. Architectural Options to Protect IP While Keeping T1 Publicly Accessible

| Option | Cost | Protects | Still Exposed | Recommendation |
|---|---|---|---|---|
| **1. Private source repo → public Pages artifact + `esbuild`/Terser minification** | Free (GitHub Pro/Free private repo) | Hides `alpha/`, `studies/`, `validation/`, `scripts/*.py`, `three_bo.cjs`, `T1_*.md`, git history/emails | Client JS bundles can still be beautified | **Phase 1 baseline** |
| **2. Private CI precomputation + "dumb" public static UI (Recommended sweet spot for EOD)** | Free–Low | Moves `aplus_screener.js`, `genesis_2x.js`, `regime_engine.js`, `swing_lab_engine.js`, `intelligence_engine.js`, `false_breakout_engine.js`, `intraday_engine.js`, `three_bo.cjs`, `entries.cjs` out of browser JS. Private repo CI pushes **only final ranked/bucketed JSON outputs** to public `t1-public` Pages repo (no sub-weights, no formulas, no `alpha/reports/` internals) | Outputs/picks observable over time (black-box) | **Best balance of zero cost + strong IP protection** |
| **3. Private backend API (Cloudflare Workers / Cloud Run) + Auth/Rate Limits** | Low–Moderate | Strongest protection: dynamic filtering, custom weights, universe scoring, and full research reports stay server-side behind CORS + Turnstile/auth + rate limits. Also solves `yahoo-proxy` & cron scheduling | Operational overhead; free-tier limits | **Phase 3 if monetizing or launching custom multi-user scans** |
| **4. Immediate data-exposure cleanup (no repo split needed)** | Free | Remove `alpha/reports/{discovery_summary,analogues_index}.json` & `T1_SCREENER_IMPLEMENTATION_MAP.md` from public site if considered proprietary; verify `MCapital` license | Client JS code still exposed | **Owner decision** |

> **Critical Prerequisite Before Migrating:** GitHub Pages on Free plans requires the *published* repo to be public (or GitHub Pro/Team for private Pages). To keep `https://breakoutcharts18-source.github.io/t1/` working seamlessly while hiding source code, use a **two-repo pattern**: private `t1-core` (code, CI, research, `paper-data`) deploys sanitized static `_site/` + output JSONs to public `t1` (`gh-pages` / Pages artifact)! **Do not execute this migration without explicit owner approval.**
