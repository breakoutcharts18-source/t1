/* Breakout Charts T1 — Thin Read-Only Public Projection Adapter (V5)
 *
 * Used by `--mode public-thin` builds once the private backend publishes sanitized
 * `public-*.json` projections. Contains ZERO screener rules, weights, or thresholds.
 * Supports ETag conditional revalidation, optional auth hook, freshness tagging,
 * and last-known-good local fallback.
 */
(function (root) {
  'use strict';

  const ALLOWED_FRESHNESS = new Set(['verified_realtime', 'delayed', 'eod', 'stale', 'unavailable']);
  const FORBIDDEN_KEYS = new Set([
    'SCORE_WEIGHTS', 'SEV_WEIGHT', 'DEFAULT_WEIGHTS', 'weights', 'methodology', 'postureBands', 'formula',
  ]);
  const memoryCache = new Map();
  const etagCache = new Map();
  let authHeaderProvider = null;

  function setAuthHeaderProvider(fn) {
    authHeaderProvider = typeof fn === 'function' ? fn : null;
  }

  function hasLeakedKey(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 4) return false;
    if (Array.isArray(obj)) {
      for (let i = 0; i < Math.min(obj.length, 5); i++) {
        if (hasLeakedKey(obj[i], depth + 1)) return true;
      }
      return false;
    }
    for (const k of Object.keys(obj)) {
      if (FORBIDDEN_KEYS.has(k)) return true;
      if (hasLeakedKey(obj[k], depth + 1)) return true;
    }
    return false;
  }

  function classifyFreshness(payload, fallbackFreshness) {
    if (payload && ALLOWED_FRESHNESS.has(payload.freshness)) return payload.freshness;
    const latest = String(payload?.latest || payload?.session_date || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(latest)) {
      const ageDays = (Date.now() - Date.parse(latest + 'T10:00:00Z')) / 86400000;
      if (ageDays > 5) return 'stale';
      return fallbackFreshness || 'eod';
    }
    return 'unavailable';
  }

  function storageKey(name) {
    return `t1-public-proj-v1:${name}`;
  }

  function readFallback(name) {
    if (memoryCache.has(name)) return memoryCache.get(name);
    try {
      const raw = root.localStorage?.getItem(storageKey(name));
      if (raw) {
        const parsed = JSON.parse(raw);
        memoryCache.set(name, parsed);
        return parsed;
      }
    } catch {}
    return null;
  }

  function writeFallback(name, data) {
    memoryCache.set(name, data);
    try {
      root.localStorage?.setItem(storageKey(name), JSON.stringify(data));
    } catch {}
  }

  async function fetchProjection(name, url, opts = {}) {
    const fetchImpl = opts.fetch || root.fetch;
    if (typeof fetchImpl !== 'function') {
      const cached = readFallback(name);
      return { ok: !!cached, data: cached, fromCache: true, freshness: cached ? 'stale' : 'unavailable', error: 'fetch unavailable' };
    }
    const headers = { Accept: 'application/json' };
    const prevEtag = etagCache.get(name);
    if (prevEtag) headers['If-None-Match'] = prevEtag;
    if (authHeaderProvider) {
      const extra = await authHeaderProvider();
      if (extra && typeof extra === 'object') Object.assign(headers, extra);
    }
    const started = Date.now();
    try {
      const resp = await fetchImpl(url, {
        method: 'GET',
        headers,
        cache: 'no-cache',
        credentials: opts.credentials || 'same-origin',
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(opts.timeoutMs || 10000) : undefined,
      });
      const latencyMs = Date.now() - started;
      if (resp.status === 304) {
        const cached = readFallback(name);
        if (cached) {
          return { ok: true, data: cached, notModified: true, fromCache: true, latencyMs, freshness: classifyFreshness(cached, opts.defaultFreshness) };
        }
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const payload = await resp.json();
      if (!payload || typeof payload !== 'object') throw new Error('Invalid projection JSON');
      if (hasLeakedKey(payload)) throw new Error('Projection rejected: unexpected restricted metadata key');
      const etag = resp.headers?.get?.('ETag') || resp.headers?.get?.('etag');
      if (etag) etagCache.set(name, etag);
      writeFallback(name, payload);
      return { ok: true, data: payload, fromCache: false, latencyMs, etag: etag || null, freshness: classifyFreshness(payload, opts.defaultFreshness) };
    } catch (err) {
      const cached = readFallback(name);
      return {
        ok: false,
        data: cached,
        fromCache: !!cached,
        freshness: cached ? 'stale' : 'unavailable',
        error: String(err?.message || err),
      };
    }
  }

  root.T1PublicProjection = {
    ALLOWED_FRESHNESS: [...ALLOWED_FRESHNESS],
    setAuthHeaderProvider,
    fetchProjection,
    readFallback,
    classifyFreshness,
  };
})(typeof window !== 'undefined' ? window : globalThis);
