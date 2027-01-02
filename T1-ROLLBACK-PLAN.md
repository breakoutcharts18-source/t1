# T1 Rollback Plan — Engineering V4

**Scope:** Fast, deterministic, reversible rollback procedures for every production layer touched by the V4 Reliability Release Candidate, Cloudflare Worker, automation triggers, and data branches.

---

## 1. Release Code & GitHub Pages (`main` / `_site`)

| Scenario | Exact Rollback Command / Action | Recovery Time | Verification |
|---|---|---|---|
| Regression discovered after merging PR to `main` | `git revert -m 1 <merge_sha> && git push origin main` (triggers Pages rebuild cleanly; never force-push `main`) | ~2–4 min | `node scripts/health_check.mjs --live` + check Pages deploy SHA |
| Immediate emergency freeze before PR revert | GitHub Actions → `nse-pages.yml` → **Re-run** last known-good commit (`a95845b`) workflow | ~2 min | Verify `https://breakoutcharts18-source.github.io/t1/` serves prior asset hash |
| Swing Lab lazy drawer / leaderboard issue only | `git revert <v4_perf_commit_sha>` (atomic commit independent of V1–V3 fixes) | ~2 min | Run `scripts/test_swing_lab.cjs` + `scripts/test_entry_monitor.cjs` |
| Service Worker stale cache on client browsers | Bump `CACHE_NAME` / build version hash in `scripts/build_app.mjs` + redeploy; instruct hard reload | Immediate on next visit | Check `caches.keys()` in DevTools |

---

## 2. Cloudflare Worker (`yahoo-proxy.breakoutcharts18.workers.dev`)

1. Cloudflare Dashboard → **Workers & Pages** → **`yahoo-proxy`** → **Deployments**.
2. Click **Rollback** on the previous version ID saved before deploying `workers/yahoo-proxy/worker.js`.
3. **Disable Cron Trigger dispatch independently** without rolling back the proxy: delete secret `GH_DISPATCH_TOKEN` (Worker `scheduled()` immediately becomes a safe no-op).
4. **Verify:** `curl -i https://yahoo-proxy.breakoutcharts18.workers.dev/health`.

---

## 3. Data Branches (`live-data`, `intraday-data`, `paper-data`)

- **Rule:** Never force-push or rewrite `paper-data` history (preserves immutable execution receipts and audit trail).
- **`live-data` / `intraday-data` bad snapshot:** Revert the offending commit (`git checkout <branch> && git revert HEAD`) or let the next healthy `fetch_live_yahoo.py` / `intraday_feed.cjs` run overwrite with validated data. Frontend keeps last-known-good snapshots and displays `STALE` honestly.
- **`paper-data` accidental duplicate/bad event:** Append a compensating correction record per ledger schema; keep original event for forensics.

---

## 4. Telegram Alert Pipeline

1. Immediate stop: GitHub → **Actions** → **Disable workflow** on `intraday.yml` / `paper.yml` (or clear Telegram dispatch flag).
2. Suspected credential leak: revoke bot token immediately via `@BotFather` (`/revoke`), rotate GitHub Actions secret `TELEGRAM_BOT_TOKEN`.
3. Verify zero messages emitted during dry run (`scripts/test_telegram_validation.mjs` uses isolated mocks only).

---

## 5. Escalation & Pre-Release Checkpoints

- Last known-good `main` commit before V4 RC: **`a95845b`** ("Prefer Yahoo for intraday candles").
- Engineering branch commits are strictly atomic and revertible:
  - V1: `9994325`, `e8df16a`
  - V2: `375981d`, `42966b1`
  - V3: `5bac521`, `6f47ea0`
  - V4: separate commits for (a) Swing Lab DOM optimization, (b) isolated V4 tooling/AME contract, and (c) V4 deliverables/evidence package.
- **Note:** Never delete `evidence/v3/` or `evidence/v4/` audit archives during rollback.
