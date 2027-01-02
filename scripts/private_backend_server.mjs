#!/usr/bin/env node
/**
 * T1 Engineering V5 — Deployment-Ready Private Backend Projection Server
 *
 * Serves ONLY sanitized `public-*.json` projection files (built by
 * scripts/private_backend_prototype.mjs) with:
 *   - ETag / If-None-Match 304 conditional caching
 *   - Origin-allowlisted CORS + X-Content-Type-Options: nosniff
 *   - Timing-safe bearer auth on POST /internal/reload
 *   - Zero proprietary calculation modules or raw feature leakage
 *
 * Usage:
 *   PROJECTION_DIR=/path/to/projections INTERNAL_AUTH_TOKEN=... node scripts/private_backend_server.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ALLOWED_FILES = new Map([
  ['/api/v1/radar', 'public-radar.json'],
  ['/api/v1/swinglab', 'public-swinglab.json'],
  ['/api/v1/market-health', 'public-market-health.json'],
  ['/api/v1/daily-picks', 'public-daily-picks.json'],
  ['/api/v1/manifest', 'projection-manifest.json'],
]);

const DEFAULT_ALLOWED_ORIGIN_RE = /^(https:\/\/breakoutcharts18-source\.github\.io|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

function sha256Short(buf) {
  return `"${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 24)}"`;
}

function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ab.length !== bb.length || ab.length === 0) return false;
  return crypto.timingSafeEqual(ab, bb);
}

const RESTRICTED_KEYS = new Set([
  'SCORE_WEIGHTS', 'SEV_WEIGHT', 'DEFAULT_WEIGHTS', 'weights', 'weight', 'contribution',
  'formula', 'rules', 'thresholds', 'postureBands', 'minimumAvailableWeight', 'methodology',
  'lossBreakdown', 'earlyFailComparison', 'funnel', 'profiles', 'comboCurves', 'dryRatio',
  'squeeze', 'coil', 'seed', 'pull', 'three',
]);

function hasRestrictedKey(val, depth = 0) {
  if (!val || typeof val !== 'object' || depth > 8) return null;
  if (Array.isArray(val)) {
    for (const item of val) {
      const hit = hasRestrictedKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(val)) {
    if (RESTRICTED_KEYS.has(k)) return k;
    const hit = hasRestrictedKey(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}

export function createProjectionServer({
  projectionDir,
  authToken = '',
  allowedOriginRe = DEFAULT_ALLOWED_ORIGIN_RE,
  onReload = null,
  rateLimitPerMin = 120,
}) {
  let cache = new Map();
  const rateBuckets = new Map();

  function loadAll() {
    const staged = new Map();
    for (const [route, fileName] of ALLOWED_FILES.entries()) {
      const fullPath = path.join(projectionDir, fileName);
      if (!fs.existsSync(fullPath)) continue;
      const body = fs.readFileSync(fullPath);
      const parsed = JSON.parse(body.toString('utf8'));
      const leak = hasRestrictedKey(parsed);
      if (leak) throw new Error(`Refusing to serve ${fileName}: restricted key "${leak}" detected`);
      staged.set(route, {
        fileName,
        body,
        bytes: body.length,
        etag: sha256Short(body),
        latest: parsed.latest || parsed.session_date || null,
        schema: parsed.schema || null,
        loadedAt: new Date().toISOString(),
      });
    }
    if (staged.size === 0 && cache.size > 0) {
      throw new Error('Refusing empty reload; preserving last-known-good snapshots');
    }
    // Atomic swap: only replace live cache after every projection parses cleanly and passes leak scan.
    cache = staged;
    return cache.size;
  }

  function allowRate(req) {
    if (!rateLimitPerMin || rateLimitPerMin <= 0) return { ok: true };
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const winStart = now - 60000;
    const arr = (rateBuckets.get(ip) || []).filter((ts) => ts > winStart);
    if (arr.length >= rateLimitPerMin) {
      rateBuckets.set(ip, arr);
      return { ok: false, retryAfter: Math.max(1, Math.ceil((arr[0] + 60000 - now) / 1000)) };
    }
    arr.push(now);
    if (rateBuckets.size > 1000) rateBuckets.clear();
    rateBuckets.set(ip, arr);
    return { ok: true };
  }

  loadAll();

  function corsHeaders(req) {
    const origin = req.headers.origin || '';
    const h = {
      Vary: 'Origin',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    };
    if (origin && allowedOriginRe.test(origin)) {
      h['Access-Control-Allow-Origin'] = origin;
      h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
      h['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, If-None-Match';
      h['Access-Control-Expose-Headers'] = 'ETag';
    }
    return h;
  }

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin || '';
    if (origin && !allowedOriginRe.test(origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' });
      res.end(JSON.stringify({ error: 'Forbidden origin' }));
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const baseHeaders = corsHeaders(req);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, baseHeaders);
      res.end();
      return;
    }

    const rate = allowRate(req);
    if (!rate.ok) {
      res.writeHead(429, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': String(rate.retryAfter) });
      res.end(JSON.stringify({ error: 'Rate limit exceeded', retryAfterSec: rate.retryAfter }));
      return;
    }

    if ((url.pathname === '/health' || url.pathname === '/api/v1/health') && req.method === 'GET') {
      const endpoints = {};
      for (const [route, item] of cache.entries()) {
        endpoints[route] = { bytes: item.bytes, latest: item.latest, etag: item.etag, schema: item.schema, loadedAt: item.loadedAt };
      }
      res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, service: 't1-private-projection-server', loadedCount: cache.size, rateLimitPerMin, endpoints }));
      return;
    }

    if (url.pathname === '/internal/reload' && req.method === 'POST') {
      const auth = String(req.headers.authorization || '');
      const supplied = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!authToken || !timingSafeEqualStr(supplied, authToken)) {
        res.writeHead(401, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      try {
        if (typeof onReload === 'function') onReload();
        const loadedCount = loadAll();
        res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, loadedCount, reloadedAt: new Date().toISOString() }));
      } catch {
        res.writeHead(500, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'Reload failed' }));
      }
      return;
    }

    if (req.method === 'GET' && ALLOWED_FILES.has(url.pathname)) {
      const item = cache.get(url.pathname);
      if (!item) {
        res.writeHead(404, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'Projection not available' }));
        return;
      }
      if (req.headers['if-none-match'] === item.etag) {
        res.writeHead(304, { ...baseHeaders, ETag: item.etag, 'Cache-Control': 'public, max-age=120, stale-while-revalidate=300' });
        res.end();
        return;
      }
      res.writeHead(200, {
        ...baseHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        ETag: item.etag,
        'Cache-Control': 'public, max-age=120, stale-while-revalidate=300',
        'X-T1-Projection-Latest': String(item.latest || ''),
      });
      res.end(item.body);
      return;
    }

    res.writeHead(404, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  return { server, loadAll, cache };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const projectionDir = path.resolve(process.env.PROJECTION_DIR || '/tmp/t1-v4-private-proto');
  const port = Number(process.env.PORT || 8787);
  const authToken = process.env.INTERNAL_AUTH_TOKEN || '';
  const { server } = createProjectionServer({ projectionDir, authToken });
  server.listen(port, '127.0.0.1', () => {
    console.log(`T1 projection server listening on http://127.0.0.1:${port} (dir=${projectionDir})`);
  });
}
