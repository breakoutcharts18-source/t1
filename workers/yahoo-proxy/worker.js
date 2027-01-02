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

function isNseCashOpen(nowMs = Date.now()) {
  const ist = new Date(nowMs + 5.5 * 3600 * 1000);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const headers = {
    Vary: 'Origin',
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
  if (clean.startsWith('^') || /\.(NS|BO)$/.test(clean)) return clean;
  return `${clean}.NS`;
}

async function fetchYahooJson(paths) {
  let lastStatus = 502;
  let lastErr = 'Upstream request failed';
  for (const url of paths) {
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        cf: { cacheTtl: 0 },
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) return { ok: true, data: await resp.json() };
      lastStatus = resp.status;
      lastErr = `Yahoo HTTP ${resp.status}`;
    } catch (err) {
      lastErr = err && err.message ? err.message : String(err);
    }
  }
  return { ok: false, status: lastStatus, error: lastErr };
}

function finiteNum(val) {
  if (val && typeof val === 'object' && 'raw' in val) val = val.raw;
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function parseSparkChunk(payload, indices, quotes) {
  const results = payload?.spark?.result || [];
  for (const entry of results) {
    const meta = entry?.response?.[0]?.meta;
    const rawSym = String(entry?.symbol || meta?.symbol || '').toUpperCase();
    if (!meta || !rawSym) continue;
    const price = finiteNum(meta.regularMarketPrice);
    if (price === null || price <= 0) continue;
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
    const ts = finiteNum(meta.regularMarketTime);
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
      return new Response('Forbidden origin', { status: 403, headers: { Vary: 'Origin' } });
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
    let cacheKey = new Request(url.toString(), { method: 'GET' });

    if (url.pathname === '/health') {
      return jsonResp(
        { ok: true, service: 'breakoutcharts-yahoo-proxy', marketOpen, now: new Date().toISOString() },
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
        return jsonResp({ error: 'Provide ?symbols=RELIANCE.NS,TCS.NS (max 40)' }, 400, request);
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

      const indices = {};
      const quotes = {};
      let failedChunks = 0;
      for (let i = 0; i < unique.length; i += 20) {
        const chunk = unique.slice(i, i + 20);
        const encoded = encodeURIComponent(chunk.join(','));
        const res = await fetchYahooJson([
          `https://query2.finance.yahoo.com/v7/finance/spark?symbols=${encoded}&range=1d&interval=5m`,
          `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encoded}&range=1d&interval=5m`,
        ]);
        if (res.ok) parseSparkChunk(res.data, indices, quotes);
        else failedChunks += 1;
      }
      if (!Object.keys(indices).length && !Object.keys(quotes).length) {
        return jsonResp({ error: 'Yahoo Spark unavailable', failedChunks }, 502, request);
      }
      const payload = {
        schema: 't1-live-quotes-v1',
        source: 'cloudflare-yahoo-spark',
        delayedMinutes: '3-5',
        fetchedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        marketOpen,
        requestedCount: unique.length,
        updatedCount: Object.keys(indices).length + Object.keys(quotes).length,
        totalCount: Object.keys(indices).length + Object.keys(quotes).length,
        failedBatches: failedChunks,
        indices,
        quotes,
      };
      const responseTtl = failedChunks > 0 ? 0 : ttl;
      const response = jsonResp(payload, 200, request, responseTtl);
      if (responseTtl > 0) ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    }

    // Legacy single-symbol endpoint: /?symbol=RELIANCE.NS
    const sym = normalizeSymbol(url.searchParams.get('symbol') || '');
    if (!sym) {
      return jsonResp(
        { error: 'Use /?symbol=RELIANCE.NS, /spark?symbols=^NSEI,RELIANCE.NS, or /health' },
        400,
        request,
      );
    }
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
      return jsonResp({ error: res.error }, res.status >= 400 ? res.status : 502, request);
    }
    const response = jsonResp(res.data, 200, request, ttl);
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  },
};
