/**
 * Breakout Charts T1 — Delayed Yahoo Finance Proxy (Cloudflare Worker)
 *
 * Replaces `yahoo-proxy.breakoutcharts18.workers.dev` with:
 *   GET /health                        -> status & IST market window JSON
 *   GET /?symbol=RELIANCE.NS           -> single symbol v8/finance/chart JSON (legacy compatible)
 *   GET /spark?symbols=^NSEI,TCS.NS,.. -> batch up to 40 symbols normalized to t1-live-spark-v1
 *
 * Free-tier safe: max 2 Yahoo subrequests per /spark invocation (40 symbols / 20 per call),
 * edge-cached 180s during NSE cash hours (09:15–15:30 IST Mon–Fri) and 1800s off-hours.
 */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ALLOWED_ORIGIN_RE =
  /^(https:\/\/breakoutcharts18-source\.github\.io|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const SYMBOL_RE = /^\^?[A-Z0-9&_.-]{1,40}$/;
const INDEX_LABELS = {
  '^NSEI': 'NIFTY 50',
  '^NSEBANK': 'NIFTY BANK',
  '^CRSLDX': 'NIFTY 500',
  '^INDIAVIX': 'INDIA VIX',
  '^BSESN': 'SENSEX',
};
// Official NSE cash-equity holidays synced with data/sebi-rules.json (2026 & 2027).
const NSE_HOLIDAYS = new Set([
  '2026-01-15', '2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31', '2026-04-03', '2026-04-14', '2026-05-01',
  '2026-05-28', '2026-06-26', '2026-08-15', '2026-09-14', '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-24', '2026-12-25',
  '2027-01-26', '2027-03-10', '2027-03-22', '2027-03-26', '2027-04-14', '2027-04-15', '2027-04-19', '2027-05-17', '2027-06-16', '2027-10-29',
]);
const NSE_SPECIAL_REGULAR = new Set(['2026-02-01']);
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);

function isNseCashOpen(nowMs = Date.now()) {
  const ist = new Date(nowMs + 5.5 * 3600 * 1000);
  const dateStr = ist.toISOString().slice(0, 10);
  const isSpecial = NSE_SPECIAL_REGULAR.has(dateStr);
  if (!isSpecial) {
    const day = ist.getUTCDay();
    if (day === 0 || day === 6 || NSE_HOLIDAYS.has(dateStr)) return false;
  }
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const headers = {
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (origin && ALLOWED_ORIGIN_RE.test(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  } else if (!origin) {
    headers['Access-Control-Allow-Origin'] = 'https://breakoutcharts18-source.github.io';
  }
  return headers;
}

function jsonResp(body, status, request, maxAge = 0) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': maxAge > 0 ? `public, max-age=${maxAge}, s-maxage=${maxAge}` : 'no-store',
    ...corsHeaders(request),
  };
  return new Response(JSON.stringify(body), { status, headers });
}

function normalizeSymbol(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (!clean || clean.startsWith('DEMO-') || !SYMBOL_RE.test(clean)) return '';
  if (INDEX_LABELS[clean]) return clean;
  if (clean.startsWith('^')) return ''; // Restrict indices to approved Indian benchmarks only.
  if (/\.(NS|BO)$/.test(clean)) return clean;
  return `${clean}.NS`;
}

async function fetchYahooJson(paths) {
  let lastStatus = 502;
  let lastErr = 'Upstream request failed';
  const t0 = Date.now();
  for (let i = 0; i < paths.length; i++) {
    const url = paths[i];
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        cf: { cacheTtl: 0 },
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        return {
          ok: true,
          data: await resp.json(),
          latencyMs: Date.now() - t0,
          upstreamHost: new URL(url).hostname,
        };
      }
      lastStatus = resp.status;
      lastErr = `Yahoo HTTP ${resp.status}`;
      if (!RETRY_STATUSES.has(resp.status)) break;
    } catch {
      lastErr = 'Upstream timeout or network error';
    }
    if (i + 1 < paths.length) await new Promise(r => setTimeout(r, 150));
  }
  return { ok: false, status: lastStatus, error: lastErr, latencyMs: Date.now() - t0 };
}

function finiteNum(val) {
  if (val && typeof val === 'object' && 'raw' in val) val = val.raw;
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function parseSparkChunk(payload, indices, quotes, stats) {
  const results = payload?.spark?.result || [];
  const maxFutureSec = Math.floor(Date.now() / 1000) + 60;
  for (const entry of results) {
    const meta = entry?.response?.[0]?.meta;
    const rawSym = String(entry?.symbol || meta?.symbol || '').toUpperCase();
    if (!meta || !rawSym) continue;
    const price = finiteNum(meta.regularMarketPrice);
    if (price === null || price <= 0) continue;
    const ts = finiteNum(meta.regularMarketTime);
    if (ts !== null && ts > maxFutureSec) {
      if (stats) stats.droppedFuture += 1;
      continue;
    }
    const prevRaw = finiteNum(meta.previousClose);
    const chartPrevRaw = finiteNum(meta.chartPreviousClose);
    const prev = prevRaw !== null && prevRaw > 0 ? prevRaw : (chartPrevRaw !== null && chartPrevRaw > 0 ? chartPrevRaw : null);
    let chg = finiteNum(meta.regularMarketChangePercent);
    if (chg === null && prev !== null && prev > 0) chg = ((price / prev) - 1) * 100;
    const digits = rawSym === '^INDIAVIX' ? 3 : 2;
    const round = v => (v === null ? null : Number(v.toFixed(digits)));
    const hi = finiteNum(meta.regularMarketDayHigh);
    const lo = finiteNum(meta.regularMarketDayLow);
    const vol = finiteNum(meta.regularMarketVolume);
    const rec = [
      round(price),
      round(prev),
      chg === null ? null : Number(chg.toFixed(2)),
      round(hi),
      round(lo),
      vol !== null && vol >= 0 ? Math.trunc(vol) : null,
      ts !== null && ts > 0 ? Math.trunc(ts) : null,
    ];
    if (INDEX_LABELS[rawSym]) {
      rec.push(INDEX_LABELS[rawSym]);
      indices[rawSym] = rec;
    } else {
      const base = rawSym.replace(/\.(NS|BO)$/, '');
      if (rawSym.endsWith('.BO') && Object.hasOwn(quotes, base)) continue;
      quotes[base] = rec;
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    if (origin && !ALLOWED_ORIGIN_RE.test(origin)) {
      return new Response('Forbidden origin', { status: 403, headers: { Vary: 'Origin', 'X-Content-Type-Options': 'nosniff' } });
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method !== 'GET') {
      return jsonResp({ error: 'Method not allowed' }, 405, request);
    }

    const url = new URL(request.url);
    const marketOpen = isNseCashOpen();
    const cache = caches.default;
    let cacheKey;

    if (url.pathname === '/health') {
      return jsonResp(
        { ok: true, service: 'breakoutcharts-yahoo-proxy', marketOpen, freshnessMode: 'delayed', now: new Date().toISOString() },
        200,
        request,
        30,
      );
    }

    // Batch delayed quotes endpoint: /spark?symbols=^NSEI,RELIANCE.NS,TCS.NS
    if (url.pathname === '/spark') {
      const rawList = (url.searchParams.get('symbols') || '')
        .split(',')
        .map(normalizeSymbol)
        .filter(Boolean);
      const unique = [...new Set(rawList)].sort().slice(0, 40);
      if (!unique.length) {
        return jsonResp({ error: 'Provide ?symbols=RELIANCE.NS,TCS.NS (max 40 NSE/BSE equities or approved indices)' }, 400, request);
      }

      const canonUrl = new URL(url.origin + url.pathname);
      canonUrl.searchParams.set('symbols', unique.join(','));
      cacheKey = new Request(canonUrl.toString(), { method: 'GET' });
      const ttl = marketOpen ? 180 : 1800;
      const hit = await cache.match(cacheKey);
      if (hit) {
        const res = new Response(hit.body, hit);
        const ch = corsHeaders(request);
        for (const [k, v] of Object.entries(ch)) res.headers.set(k, v);
        res.headers.set('X-Cache', 'HIT');
        return res;
      }

      const reqStart = Date.now();
      const indices = {};
      const quotes = {};
      const stats = { droppedFuture: 0 };
      const upstreamHosts = [];
      let failedChunks = 0;
      for (let i = 0; i < unique.length; i += 20) {
        const chunk = unique.slice(i, i + 20);
        const encoded = encodeURIComponent(chunk.join(','));
        const res = await fetchYahooJson([
          `https://query2.finance.yahoo.com/v7/finance/spark?symbols=${encoded}&range=1d&interval=5m`,
          `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encoded}&range=1d&interval=5m`,
        ]);
        if (res.ok) {
          upstreamHosts.push(res.upstreamHost);
          parseSparkChunk(res.data, indices, quotes, stats);
        } else {
          failedChunks += 1;
        }
      }
      if (!Object.keys(indices).length && !Object.keys(quotes).length) {
        const errRes = jsonResp(
          { error: 'Yahoo Spark unavailable', failedChunks, droppedFutureCount: stats.droppedFuture, latencyMs: Date.now() - reqStart },
          502,
          request,
          30,
        );
        ctx.waitUntil(cache.put(cacheKey, errRes.clone()));
        return errRes;
      }
      const payload = {
        schema: 't1-live-quotes-v1',
        source: 'cloudflare-yahoo-spark',
        delayedMinutes: 'delayed',
        freshness: marketOpen ? 'delayed' : 'eod',
        delayCaveat: 'Delayed Yahoo Finance Spark feed; not real-time.',
        fetchedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        latencyMs: Date.now() - reqStart,
        upstreamHosts: [...new Set(upstreamHosts)],
        droppedFutureCount: stats.droppedFuture,
        marketOpen,
        requestedCount: unique.length,
        updatedCount: Object.keys(indices).length + Object.keys(quotes).length,
        totalCount: Object.keys(indices).length + Object.keys(quotes).length,
        failedBatches: failedChunks,
        indices,
        quotes,
      };
      const responseTtl = failedChunks > 0 ? 30 : ttl;
      const response = jsonResp(payload, 200, request, responseTtl);
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    }

    // Backward-compatible daily OHLCV endpoint matching deployed Worker 6432b567:
    // GET /?symbols=RELIANCE,TCS&from=1798416000 -> {"results":[{"s":"RELIANCE","rows":[["YYYY-MM-DD",o,h,l,c,v],...]}]}
    if (url.pathname === '/' && url.searchParams.has('symbols') && url.searchParams.has('from')) {
      const fromSec = Number(url.searchParams.get('from'));
      if (!Number.isFinite(fromSec) || fromSec < 0) {
        return jsonResp({ error: 'Invalid ?from=<unix_seconds> parameter' }, 400, request);
      }
      const dailyList = [...new Set(
        (url.searchParams.get('symbols') || '').split(',').map(normalizeSymbol).filter(Boolean).filter(s => !s.startsWith('^'))
      )].sort().slice(0, 20);
      if (!dailyList.length) {
        return jsonResp({ error: 'Provide equity ?symbols=RELIANCE,TCS&from=<unix_seconds>' }, 400, request);
      }
      const toSec = Math.floor(Date.now() / 1000) + 86400;
      const canonDaily = new URL(url.origin + '/');
      canonDaily.searchParams.set('symbols', dailyList.join(','));
      canonDaily.searchParams.set('from', String(Math.floor(fromSec)));
      cacheKey = new Request(canonDaily.toString(), { method: 'GET' });
      const hit = await cache.match(cacheKey);
      if (hit) {
        const res = new Response(hit.body, hit);
        const ch = corsHeaders(request);
        for (const [k, v] of Object.entries(ch)) res.headers.set(k, v);
        res.headers.set('X-Cache', 'HIT');
        return res;
      }
      const results = [];
      for (const s of dailyList) {
        const enc = encodeURIComponent(s);
        const r = await fetchYahooJson([
          `https://query2.finance.yahoo.com/v8/finance/chart/${enc}?interval=1d&period1=${Math.floor(fromSec)}&period2=${toSec}`,
          `https://query1.finance.yahoo.com/v8/finance/chart/${enc}?interval=1d&period1=${Math.floor(fromSec)}&period2=${toSec}`,
        ]);
        if (!r.ok) continue;
        const chartRes = r.data?.chart?.result?.[0];
        const tsArr = chartRes?.timestamp || [];
        const q = chartRes?.indicators?.quote?.[0] || {};
        const rows = [];
        for (let i = 0; i < tsArr.length; i++) {
          const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
          if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l)) continue;
          const d = new Date((tsArr[i] + 5.5 * 3600) * 1000).toISOString().slice(0, 10);
          rows.push([d, o, h, l, c, Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0]);
        }
        results.push({ s: s.replace(/\.(NS|BO)$/, ''), rows });
      }
      const dailyResp = jsonResp({ results }, 200, request, marketOpen ? 300 : 1800);
      ctx.waitUntil(cache.put(cacheKey, dailyResp.clone()));
      return dailyResp;
    }

    // Legacy single-symbol endpoint: /?symbol=RELIANCE.NS (canonicalized cache key)
    const sym = normalizeSymbol(url.searchParams.get('symbol') || '');
    if (!sym) {
      return jsonResp(
        { error: 'Use /?symbols=RELIANCE,TCS&from=<unix>, /?symbol=RELIANCE.NS, /spark?symbols=^NSEI,RELIANCE.NS, or /health' },
        400,
        request,
      );
    }
    const canonSingle = new URL(url.origin + '/');
    canonSingle.searchParams.set('symbol', sym);
    cacheKey = new Request(canonSingle.toString(), { method: 'GET' });
    const ttl = marketOpen ? 120 : 1800;
    const hit = await cache.match(cacheKey);
    if (hit) {
      const res = new Response(hit.body, hit);
      const ch = corsHeaders(request);
      for (const [k, v] of Object.entries(ch)) res.headers.set(k, v);
      res.headers.set('X-Cache', 'HIT');
      return res;
    }
    const encodedSym = encodeURIComponent(sym);
    const res = await fetchYahooJson([
      `https://query2.finance.yahoo.com/v8/finance/chart/${encodedSym}?interval=5m&range=1d`,
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodedSym}?interval=5m&range=1d`,
    ]);
    if (!res.ok) {
      const errStatus = res.status >= 400 ? res.status : 502;
      const negTtl = errStatus === 404 ? 60 : 20;
      const errRes = jsonResp({ error: res.error, latencyMs: res.latencyMs }, errStatus, request, negTtl);
      ctx.waitUntil(cache.put(cacheKey, errRes.clone()));
      return errRes;
    }
    const response = jsonResp(res.data, 200, request, ttl);
    response.headers.set('X-Upstream-Latency-Ms', String(res.latencyMs));
    response.headers.set('X-Upstream-Host', res.upstreamHost);
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  },

  // Optional free-tier Cron Trigger handler to bypass GitHub Actions schedule omissions.
  // Safe no-op unless the owner sets secret GH_DISPATCH_TOKEN (fine-grained PAT: Actions R/W on repo only).
  async scheduled(event, env, ctx) {
    const token = env && typeof env.GH_DISPATCH_TOKEN === 'string' ? env.GH_DISPATCH_TOKEN.trim() : '';
    if (!token) return;
    const repo = env.GH_REPO || 'breakoutcharts18-source/t1';
    const ref = env.GH_REF || 'main';
    const nowMs = Number.isFinite(event?.scheduledTime) ? event.scheduledTime : Date.now();
    const ist = new Date(nowMs + 5.5 * 3600 * 1000);
    const dateStr = ist.toISOString().slice(0, 10);
    const isSpecial = NSE_SPECIAL_REGULAR.has(dateStr);
    const day = ist.getUTCDay();
    if (!isSpecial && (day === 0 || day === 6 || NSE_HOLIDAYS.has(dateStr))) return;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const targets = [];
    if (mins >= 9 * 60 + 15 && mins <= 15 * 60 + 45) {
      if (mins % 15 === 0) targets.push('live-quotes.yml');
      if (mins % 10 === 0) targets.push('intraday.yml');
    } else if (mins >= 16 * 60 + 15 && mins <= 23 * 60 + 30 && mins % 30 === 0) {
      targets.push('eod-auto-sync.yml');
    }
    if (!targets.length) return;
    const slotKey = Math.floor(mins / 5);
    const cache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'breakoutcharts-yahoo-proxy-cron',
      'Content-Type': 'application/json',
    };
    const jobs = targets.map(async wf => {
      const dedupeReq = cache ? new Request(`https://cron-dedupe.internal/${wf}/${dateStr}/${slotKey}`, { method: 'GET' }) : null;
      if (dedupeReq) {
        const seen = await cache.match(dedupeReq);
        if (seen) return; // Duplicate cron retry inside same 5-minute slot suppressed.
      }
      let dispatched = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const resp = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${wf}/dispatches`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ ref }),
            signal: AbortSignal.timeout(8000),
          });
          if (resp.ok || (resp.status >= 400 && !RETRY_STATUSES.has(resp.status))) {
            dispatched = resp.ok;
            break;
          }
        } catch { /* Never throw out of scheduled() and leak headers */ }
        if (attempt === 0) await new Promise(r => setTimeout(r, 150));
      }
      if (dispatched && dedupeReq) {
        await cache.put(dedupeReq, new Response('1', { status: 200, headers: { 'Cache-Control': 'public, max-age=300' } }));
      }
    });
    if (ctx?.waitUntil) ctx.waitUntil(Promise.all(jobs));
    else await Promise.all(jobs);
  },
};
