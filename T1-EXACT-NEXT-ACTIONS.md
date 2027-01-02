# T1 — Exact Next Actions (Minimal Owner Checklist)

Everything safe and reversible through **V5.6 → V6.0** has been implemented, tested, verified, and packaged. Only the following **manual / credential / approval** items remain:

### 1. Review & Merge Marathon Draft PR *(~1 min)*
- Open the latest Marathon Draft PR (link in final report) — verify CI is green (`SUCCESS`, `CLEAN`) — approve & merge.
- Rollback if ever needed: `git revert -m 1 <merge_sha>` (prior safe checkpoints: PR #103 `e155040`, PR #102 `d839f07`, PR #101 `76cb3fc`).

### 2. Activate Separate Cloudflare Scheduler Worker `t1-cron-dispatch` *(~5 min, ₹0)*
- **Do NOT overwrite existing Worker `6432b567`!**
- Follow [`T1-CLOUDFLARE-OWNER-ACTIVATION-GUIDE.md`](T1-CLOUDFLARE-OWNER-ACTIVATION-GUIDE.md):
  1. Create Worker named **`t1-cron-dispatch`**, paste [`workers/t1-cron-dispatch/worker.js`](workers/t1-cron-dispatch/worker.js).
  2. Create 90-day fine-grained PAT (`Actions: Read and write` on `breakoutcharts18-source/t1` only; rotate **2027-04-02**).
  3. Set secret `GH_DISPATCH_TOKEN`, var `DISPATCH_ENABLED="true"`, optional `DISPATCH_DRY_RUN="true"` → `"false"`, optional HTTPS `INCIDENT_WEBHOOK_URL`.
  4. Add Cron Triggers: `*/5 3-10 * * 1-5` and `*/30 10-18 * * 1-5`.
  5. Verify `/status` shows `"version": "v5.5"`, `"separateFromDailyWorker": "6432b567 untouched"`, `"tokenConfigured": true`.

### 3. Execute Monday `2027-01-04` Live-Market Verification *(IST session)*
- Follow [`T1-MONDAY-2027-01-04-VERIFICATION.md`](T1-MONDAY-2027-01-04-VERIFICATION.md) (also bundled inside `T1-MONDAY-LIVE-VERIFICATION-KIT.zip`).
- Run at `10:30–11:30 IST`:
  ```bash
  node scripts/monday_live_verify.mjs --out evidence/monday_2027_01_04_scorecard.json
  ```
- Inspect the live `ops-monitor.yml` dashboard artifact (`t1-ops-dashboard-<run_id>`) — verify Yahoo NSE live lag vs `p50=40s` historical baseline and peak morning queue lag.
- **Do NOT re-send Telegram `op_test=true`** (message `#5858` already delivered!).

### 4. Owner Product Decisions (No Auto-Activation Without Approval)
1. **Expand intraday universe beyond 224 F&O stocks?** `1,525` non-F&O mid-cap/small-cap cash equities **already have valid `intraday-levels.json`**. Config [`configs/intraday_cash_universe.json`](configs/intraday_cash_universe.json) is ready (`enabled: false`). Decide whether to approve Tier 2 (`750` liquid EQ, 5m) or Tier 3 (`1,700` EQ, 10m on GitHub Actions).
2. **Corporate-action exclusions (`47` F&O / `157` EOD) + `2` missing tickers (`ICICILIFE`, `LTM`):** Upstream `EkDost NSE` mirror leaves `593` unresolved events (`split`/`bonus`/`consolidation` only); keep fail-closed guard active until official verified adjustments are ingested. Investigate `ICICILIFE` (`INE726G01019`) & `LTM` (`INE214T01019`) ticker mapping in EOD master.
3. **Wire 3BO / 3BO Pro / Three Patti Pro to public Telegram?** Currently UI/EOD-only by design (`NOT_WIRED_BY_DESIGN`); requires explicit owner approval on signal volume/frequency.
4. **Private-backend migration (`--mode public-thin`) & repo visibility:** Parity verified `94.3%` gzip smaller with `0` leaks, but moving client JS alone does **not** protect source already in public GitHub history. Requires private backend host + private repo decision before activating.
5. **AME-03 integration:** Keep **`AME_ENABLED=false`** until Antigravity 1 completes independent validation.
