# T1 Engineering Resume Checkpoint (V5.2 — 2027-01-02T10:21Z)

Use this file to resume in <30 seconds without repeating any V1–V5.2 work.

## 1. Live Production State (`main`)
- **`main` HEAD:** `a0a9836c23d49ad8c900656712d8136da0691340` (PR #99 merged `2027-01-02T10:05:11Z` via merge commit; prior rollback SHA: `a95845bd1b9a7a56b3f52add0ba19115e388569e`).
- **Live URL:** `https://breakoutcharts18-source.github.io/t1/` — build **`c2c895e9b1`** (`app.9c369e57d5.css`, `app-core.d2089523c4.js`), **`42/42 PASS`** desktop+mobile (`maxDOM=6,289`, Swing Lab `5,195`, mobile scan `dockGap=6px`).
- **Pages deploy run:** `53282247581` (`completed/success`, 6m27s). Paper push `53282247544` (`success`). Paper `workflow_run` `53282949136` (`success`). Intraday `workflow_run` `53282949150` (`completed/success`, **`Delivery counts: sent=3 queued=0 unknown=0 rejected=0`**).
- **`FIX-01` LIVE-VERIFIED:** `eod-auto-sync.yml` run `53283801248` (`a0a9836`) logged `Expected=2027-01-01, Published=2027-01-01` — `JSONDecodeError` cured!
- **`data-quality.json` LIVE:** Honestly flags **`"stale": 2`** (`overall_status: "attention"`, `healthy: 6`, `partial: 13`, `unavailable: 0`) — previously masked as `0`.
- **Closed PRs:** #70, #76 (superseded by #99). **Preserved PR:** #97 (`research/phase01-local`, Draft, untouched).

## 2. Actual Secret Names (Names Only — Never Echo Values)
- `T1_PAPER_BOT_TOKEN` (Telegram bot) — set `2026-12-31T10:23:29Z`.
- `T1_PAPER_KEY` (AES ledger key for encrypted `paper-data`) — set `2026-12-31T10:15:20Z`.
- Channel destination is stored encrypted inside `paper-data` (`state.telegram.channel.chat`), verified via `checkChannel()`.

## 3. V5.2 Branch Ready for Review (`engineering/v5.2-ops-activation`)
- `.github/workflows/ops-monitor.yml` — zero-secret autonomous monitoring (`04:15Z`, `10:15Z`, `13:30Z` Mon–Fri), caches `ops_incident_state.json` (6h dedupe), uploads `ops-dashboard.html` artifact, posts Step Summary.
- `.github/workflows/intraday.yml` — fixes weekend defect caught in `53282949150` (gates Step 8 `--triggers` on `market_open == 'true' || workflow_dispatch`).
- `scripts/paper/run.mjs` + `.github/workflows/paper.yml` — adds explicit `--op-test` / `workflow_dispatch` input `op_test` (default `false`) sending **one** labelled `[T1 OPERATIONAL TEST — NOT A TRADING SIGNAL]` message inside GitHub Actions using `T1_PAPER_BOT_TOKEN` (60-min dedupe via `state.lastOpTestAt`).
- `scripts/verify_projection_parity.mjs` — proved **exact numerical parity** (`radar`: 1,863 rows / 0 mismatches, `swinglab`: 167 rows / 0 mismatches, `market-health`: 3 fields / 0 mismatches), **`0` leaks**, raw **`−92.5%`**, gzip **`639,385 → 36,515 B` (`−94.3%`)**.
- `scripts/ame_adapter.mjs` + `scripts/test_ame_adapter.mjs` — complete handlers for `candidateSignal`, `compositeRanking`, `portfolioRiskState`, `paperExecutionEvent` (strips `qty`/`capital`), `emaStopUpdate` (`monotonicRaiseOnly`), all disabled by default (`AME_ENABLED=false`).
- **Tests:** **`64/64 PASS`** (`test_ame_adapter`, `test_private_backend`, `test_yahoo_proxy`, `test_telegram_validation`, `test_paper`, `test_intraday`).

## 4. Live Upstream Probe Baseline (`evidence/v5.2/e2e_provider_diagnostics.json`, Saturday)
- `yahoo_proxy` (`/health`, `/spark`): **`HTTP 400`** (`110–162 ms`, `11 B`) — legacy Worker still deployed.
- `yahoo_spark_direct`: `HTTP 200` (`140 ms`, `8,067 B`).
- `yahoo_chart_1m`: `HTTP 200` (`175 ms`, `145,422 B`).
- `groww_chart_1m`: `HTTP 200` (`434 ms`, `18,487 B`).
- `nse_archive_2027_01_01`: `HTTP 200` (`509 ms`, `401,882 B`).
- `ekdost_mirror_index`: `HTTP 200` (`266 ms`, `7,584 B`).

## 5. Exact Remaining Manual / Approval Steps
1. **Merge V5.2 Draft PR** (ships `ops-monitor.yml`, `intraday.yml` weekend fix, `paper.yml` `op_test`, parity verifier, full AME adapters), then run `gh workflow run paper.yml -f op_test=true` to fire the approved labelled Telegram notice cleanly inside Actions (zero token exposure!).
2. **Deploy `workers/yahoo-proxy/worker.js` to Cloudflare** (`T1-WORKER-AND-CRON-ACTIVATION.md`) — fixes live `HTTP 400`.
3. **Create 90-day fine-grained PAT** (`Actions: Read and write` on `breakoutcharts18-source/t1` ONLY) → save as Cloudflare secret `GH_DISPATCH_TOKEN` → add Cron Triggers `*/5 3-10 * * 1-5` & `*/30 10-18 * * 1-5`.
4. **Live Monday verification (`2027-01-04`, `09:15–15:30 IST`):** Measure real quote/trigger cadence; do NOT claim 1-min alert reliability until observed live.
5. **Private backend cutover (future):** Create `t1-private` repo (₹0/mo free tier: Actions + Pages + Cloudflare Workers 100k req/day), verify full-app UI parity before switching `--mode eod` → `--mode public-thin`.
6. **Do NOT touch:** `alpha/`, `studies/`, `validation/`, `research/`, `data/edge-history.json`, consumed `2024–2026` holdout, `paper-data`, PR #97.
