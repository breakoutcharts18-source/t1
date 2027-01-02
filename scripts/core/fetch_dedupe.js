/* T1 V6.0 — Same-origin static snapshot fetch deduplicator.
 * Eliminates duplicate multi-MB downloads of identical EOD/data JSON files
 * (e.g., live-fundamentals.json fetched 3x = ~5.6 MB gzip wasted on startup)
 * without altering live quotes, intraday feeds, POSTs, or strategy logic.
 * Entries expire automatically after 20s so memory is freed promptly after boot. */
(function (root) {
  'use strict';
  if (!root || typeof root.fetch !== 'function' || root.__bcFetchDedupeInstalled) return;
  const TTL_MS = 20000;
  const ALLOW_RE = /\/(?:eod|data)\/(?:live-fundamentals|live-events|groups|swinglab|radar|scan|daily_picks|company-metrics-baseline|live-deals)\.json$/;
  const origFetch = root.fetch.bind(root);
  const cache = new Map();
  const stats = { hits: 0, misses: 0, savedEstimatedBytes: 0 };
  root.__bcFetchDedupeInstalled = true;
  root.__bcFetchDedupeStats = stats;

  function cacheKey(input, init) {
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    if (method !== 'GET') return null;
    const rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
    if (!rawUrl) return null;
    let u;
    try { u = new URL(rawUrl, root.location ? root.location.href : 'http://localhost/'); }
    catch { return null; }
    if (root.location && u.origin !== root.location.origin) return null;
    if (u.search) return null; // Never cache explicit cache-busted or parameterized queries.
    if (!ALLOW_RE.test(u.pathname)) return null;
    return u.pathname;
  }

  function makeResponse(entry) {
    return new Response(entry.text, {
      status: entry.status,
      statusText: entry.statusText,
      headers: entry.headers,
    });
  }

  function installDedupe() {
    root.fetch = function (input, init) {
      const key = cacheKey(input, init);
      if (!key) return origFetch(input, init);

      const now = Date.now();
      const existing = cache.get(key);
      if (existing && (now - existing.createdAt) < TTL_MS) {
        stats.hits++;
        return existing.promise.then((out) => {
          if (!out || !out.entry) return origFetch(input, init);
          stats.savedEstimatedBytes += out.entry.bytes;
          return makeResponse(out.entry);
        });
      }

      stats.misses++;
      const promise = origFetch(input, init).then(async (res) => {
        if (!res || !res.ok) {
          cache.delete(key);
          return { raw: res };
        }
        const text = await res.text();
        const headers = new Headers();
        const ct = res.headers && res.headers.get && res.headers.get('content-type');
        headers.set('content-type', ct || 'application/json; charset=utf-8');
        const entry = { text, bytes: text.length, status: res.status, statusText: res.statusText || 'OK', headers };
        const timer = setTimeout(() => {
          if (cache.get(key)?.promise === promise) cache.delete(key);
        }, TTL_MS);
        if (timer && typeof timer.unref === 'function') timer.unref();
        return { entry };
      }, (err) => {
        cache.delete(key);
        throw err;
      });

      cache.set(key, { createdAt: now, promise });
      return promise.then((out) => (out.entry ? makeResponse(out.entry) : out.raw));
    };
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { cacheKey, installDedupe, ALLOW_RE, TTL_MS };
  }
  installDedupe();
})(globalThis);
