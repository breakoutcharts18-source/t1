# T1 — Cloudflare Owner Activation Guide (`t1-cron-dispatch`, v5.5)

**IMPORTANT:** Keep your existing daily OHLCV Worker **`yahoo-proxy` (active version `6432b567`)** **100% UNTOUCHED**.  
Create **`t1-cron-dispatch`** as a **brand-new, separate** Cloudflare Worker.

---

## Step 1 — Create the Separate Cloudflare Worker (2 minutes)
1. Sign in to Cloudflare Dashboard → **Workers & Pages** → **Create** → **Create Worker**.
2. Name it exactly: **`t1-cron-dispatch`**.
3. Click **Deploy** (placeholder is fine), then click **Edit code**.
4. Delete the placeholder and paste the entire contents of [`workers/t1-cron-dispatch/worker.js`](workers/t1-cron-dispatch/worker.js).
5. Click **Deploy**.

## Step 2 — Create a Least-Privilege 90-Day GitHub Token (2 minutes)
*(Never paste the token in chat, source code, or evidence files.)*
1. GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Token name: `t1-cron-dispatch-90d`
3. Expiration: **90 days** *(set a calendar reminder for rotation on **April 2, 2027**!)*.
4. Repository access: **Only select repositories** → **`breakoutcharts18-source/t1`**.
5. Repository permissions:
   - **Actions:** **Read and write**
   - *(Everything else: **No access**)*
6. Click **Generate token** and copy it once directly into Step 3.

## Step 3 — Configure Secrets & Emergency Switch in Cloudflare (1 minute)
In **`t1-cron-dispatch` → Settings → Variables and Secrets**:

| Type | Name | Value | Purpose |
|---|---|---|---|
| **Secret** | `GH_DISPATCH_TOKEN` | *(your 90d PAT)* | Authenticates `GET /runs` and `POST /dispatches` |
| **Variable** | `DISPATCH_ENABLED` | `"true"` | **Instant emergency kill switch** (change to `"false"` anytime) |
| **Variable** | `DISPATCH_DRY_RUN` | `"true"` *(first test)* → `"false"` | Validates PAT & rules without firing workflows |
| **Secret** *(optional)* | `INCIDENT_WEBHOOK_URL` | `https://...` | Public HTTPS alert webhook on repeated failures or `401/403` PAT expiry *(localhost/private IPs blocked)* |

## Step 4 — Smoke Test Before Turning On Crons
```bash
curl -s https://t1-cron-dispatch.<your-subdomain>.workers.dev/status
```
Confirm:
- `"ok": true`
- `"version": "v5.5"`
- `"separateFromDailyWorker": "6432b567 untouched"`
- `"enabled": true`
- `"tokenConfigured": true`
- `"tradingDayToday": true` *(on Monday `2027-01-04`)*

Once confirmed, set `DISPATCH_DRY_RUN` to `"false"`.

## Step 5 — Add Cron Triggers (1 minute)
In **`t1-cron-dispatch` → Settings → Triggers → Cron Triggers**, add these exact 2 schedules:
- `*/5 3-10 * * 1-5` *(NSE cash hours `09:15–15:45 IST`: `intraday.yml` every 5m, `live-quotes.yml` every 15m)*
- `*/30 10-18 * * 1-5` *(Post-close EOD watcher `16:15–23:30 IST`: `eod-auto-sync.yml` every 30m)*

## Free-Tier Consumption Check (All Dimensions — Not Just Cron Ticks!)
| Dimension | Expected Usage | Cloudflare / GitHub Free Limit | Utilization |
|---|---|---|---|
| **CF Worker cron invocations** | `114 ticks/day` (`2,508/mo`, `112` unique slots/day) | `100,000 req/day` | **`0.114%`** |
| **CF Worker subrequests per tick** | Max `8` (`4` rules × `GET /runs` + `POST /dispatches`) | `50 subrequests/invocation` | **`16%`** *(safe!)* |
| **CF Worker CPU time** | `<5 ms` JSON/date math (waits are I/O) | `10 ms CPU/invocation` | Safe *(no heavy parsing)* |
| **CF Cache API writes** | `~121/day` (5-min slot keys + 6h incident keys) | Free Cache API | Minimal |
| **GitHub Actions dispatches** | `~121/day` (`intraday` 76, `live-quotes` 27, `eod` 15, `ops` 3) | Public repo standard runners = `₹0` | Unlimited free |
| **GitHub REST API rate limit** | Peak `~32 calls/hr` | `5,000 req/hr` per PAT | **`0.64%`** |

## Emergency Stop & Rotation Runbook
- **Instant halt:** Set `DISPATCH_ENABLED = "false"` in Cloudflare Dashboard (takes effect next tick, no redeploy).
- **PAT expired/revoked (`401/403`):** Worker skips dispatch, logs `CHECK_RUNS_FAILED`, fires optional `INCIDENT_WEBHOOK_URL` (6h dedupe). Rotate `GH_DISPATCH_TOKEN` secret in Dashboard.
- **Keep `6432b567` untouched:** Verify `https://yahoo-proxy.breakoutcharts18.workers.dev/?symbols=RELIANCE,TCS&from=1798416000` still returns HTTP 200.
