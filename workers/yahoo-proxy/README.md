# Breakout Charts — Yahoo Finance Proxy Worker

Drop-in replacement for `https://yahoo-proxy.breakoutcharts18.workers.dev/` (currently returning `HTTP 400 Bad request`).

## Endpoints
- `GET /health` — status + NSE IST market-open check
- `GET /?symbol=RELIANCE.NS` — single-symbol Yahoo `v8/finance/chart` (`5m`, `1d`), edge-cached `120s` during NSE hours (`09:15–15:30 IST`, Mon–Fri) / `1800s` off-hours
- `GET /spark?symbols=^NSEI,RELIANCE.NS,TCS.NS` — up to 40 symbols per call (max 2 upstream subrequests, free-tier safe), normalized to `t1-live-quotes-v1`, edge-cached `180s` (3 min) during NSE hours / `1800s` off-hours

## Deploy (Dashboard — ~2 minutes)
1. Open Cloudflare Dashboard → **Workers & Pages** → **`yahoo-proxy`** → **Edit code**.
2. Replace the file contents with [`worker.js`](./worker.js) and click **Deploy**.
3. Verify: `https://yahoo-proxy.breakoutcharts18.workers.dev/health` returns `{"ok":true,...}`.
4. On Breakout Charts T1, click the **`DELAYED`** pill in the top header and enable **Use Cloudflare Worker (3–5 min)**.

## Deploy (CLI)
```bash
npx wrangler deploy --config workers/yahoo-proxy/wrangler.toml
```

> **Note:** Cloudflare Workers Free tier caps outbound subrequests at 50 per invocation. Keep `/spark` calls to `<= 40` symbols (2 subrequests). Full ~1,857-symbol NSE universe sweeps run via `.github/workflows/live-quotes.yml` into the orphan `live-data` branch so both work together seamlessly.
