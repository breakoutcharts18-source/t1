# T1 Cloudflare Worker & Backup Scheduling Activation Guide (V5.1)

**Status:** Ready to execute — requires owner's Cloudflare sign-in and secret configuration (no `wrangler` or `CLOUDFLARE_API_TOKEN` exists in this VM).

---

## Step 1 — Deploy `workers/yahoo-proxy/worker.js` (Fixes Live HTTP `400`)

### Option A: Cloudflare Dashboard (Fastest, Zero CLI)
1. Open [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **`yahoo-proxy`**.
2. Click **Edit code**.
3. First copy the current deployment version ID under **Deployments** (for `<10s` rollback).
4. Replace the entire editor contents with `workers/yahoo-proxy/worker.js` from `main` (`a0a9836`).
5. Click **Deploy**.

### Option B: Wrangler CLI (Local Terminal)
```bash
cd workers/yahoo-proxy
npx wrangler login           # opens browser OAuth once
npx wrangler whoami          # verify breakoutcharts18 account
npx wrangler deploy          # publishes worker.js per wrangler.toml
```

### Immediate Smoke Verification
```bash
curl -i "https://yahoo-proxy.breakoutcharts18.workers.dev/health"
curl -i "https://yahoo-proxy.breakoutcharts18.workers.dev/spark?symbols=^NSEI,RELIANCE.NS"
node scripts/health_check.mjs --live --json /tmp/post-worker-health.json
```
Expected: `/health` returns `HTTP 200` JSON with `"freshnessMode":"delayed"`; `/spark` returns `HTTP 200` JSON with `latencyMs`, `upstreamHosts`, `droppedFutureCount`, and `delayCaveat`.

---

## Step 2 — Secure Backup Scheduling (Minimum Necessary GitHub Permissions)

GitHub Actions omits most UTC morning `schedule` slots (`03:45–10:30Z`, `start_lag=0s`). Adding a free Cloudflare Cron Trigger deterministically calls `workflow_dispatch` during NSE hours while keeping native `schedule:` as backup.

### 2a. Create Least-Privilege Fine-Grained PAT
Go to **GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token**:
- **Token name:** `t1-cloudflare-cron-dispatch`
- **Expiration:** **90 days** (set rotation reminder)
- **Repository access:** **Only select repositories → `breakoutcharts18-source/t1`**
- **Permissions (Repository permissions ONLY):**
  - **Actions:** **Read and write** *(minimum required for `POST /actions/workflows/{wf}/dispatches`)*
  - Everything else (`Contents`, `Secrets`, `Pull requests`, `Administration`, `Issues`, `Workflows`): **No access**
- **Never paste this token in chat, source code, `wrangler.toml`, or git.**

### 2b. Store as Encrypted Cloudflare Secret
- **Dashboard:** `yahoo-proxy` → **Settings → Variables and Secrets → Add** → Type: **Secret** → Name: **`GH_DISPATCH_TOKEN`** → paste PAT → **Save & Deploy**.
- **OR CLI:** `cd workers/yahoo-proxy && npx wrangler secret put GH_DISPATCH_TOKEN`.

### 2c. Enable Free-Tier Cron Triggers
- **Dashboard:** `yahoo-proxy` → **Settings → Triggers → Cron Triggers → Add**:
  1. `*/5 3-10 * * 1-5` *(NSE cash window; `worker.js` gates on `09:15–15:45 IST` + 2026–2027 holidays)*
  2. `*/30 10-18 * * 1-5` *(post-close EOD watcher; `worker.js` gates on `16:15–23:30 IST`)*
- **OR CLI:** Uncomment `[triggers]` in `workers/yahoo-proxy/wrangler.toml` and run `npx wrangler deploy`.

### Built-in Safety Guarantees
- **Idempotency / Duplicate prevention:** 5-minute Cache API dedupe key (`cron-dedupe.internal/<wf>/<date>/<slot>`) + GitHub `concurrency:` groups (`cancel-in-progress: false`).
- **Bounded retry:** 1 retry on transient GitHub `429`/5xx (`150 ms` backoff); never throws headers/secrets.
- **Free quota:** ~700–1,800 ticks/month vs **100,000 requests/day** free limit (<0.1%).
- **Instant disable / rollback:** Delete `GH_DISPATCH_TOKEN` secret (`scheduled()` immediately becomes a safe no-op).

---

## Step 3 — Optional Alternative (If Avoiding Cloudflare Secret)
Use a free scheduler (`cron-job.org`) calling the same GitHub REST dispatch endpoint on the exact same UTC windows using the same least-privilege `Actions: Read and write` PAT — note this shares the PAT with a third-party SaaS instead of keeping it inside Cloudflare.

---

## Step 4 — Telegram Smoke Test (Requires Explicit Approval First)

Existing designated public channel remains the sole production destination (no changes to `TELEGRAM_BOT_TOKEN` or `TELEGRAM_CHAT_ID`).

**Proposed clearly labelled test message (NOT sent yet):**
```text
[T1 OPERATIONAL TEST — NOT A TRADING SIGNAL]
Pipeline verification check (PR #99 / merge a0a9836).
No entry, exit, quantity, balance, P&L, or strategy rules included.
```
**Approval options:**
1. Approve sending **one** text smoke notice above to the existing designated public channel, **or**
2. Provide a private test chat ID first for `sendPhoto` + `sendMediaGroup` chart verification before any public message.

**Honest caveat:** One-minute alert reliability is **not** claimed until measured during a live NSE session (next session: **Monday `2027-01-04`, `09:15–15:30 IST`**).
