/* T1 V7.0 — Same-origin static snapshot fetch deduplicator + bounded Cache API warm cache.
 * - Eliminates duplicate cold-load downloads (47.7 MB raw saved on live desktop).
 * - Persists ONLY static daily EOD/baseline JSON snapshots in Cache Storage for 10 min
 *   (versioned by build hash; NEVER touches live-quotes, intraday, POST, or query strings)
 *   so warm reloads bypass redundant multi-MB `cache: 'no-store'` downloads without using
 *   localStorage quota.
 * - Automatically evicts expired entries and clears in-flight strings after 20s TTL. */
(function (root) {
  'use strict';
  if (!root || typeof root.fetch !== 'function' || root.__bcFetchDedupeInstalled) return;
  const MEM_TTL_MS = 20000;
  const PERSIST_TTL_MS = 10 * 60 * 1000;
  const CACHE_NAME = 't1-static-eod-v1';
  const ALLOW_RE = /\/(?:eod|data)\/(?:live-fundamentals|live-events|groups|swinglab|radar|scan|daily_picks|company-metrics-baseline|company-events-baseline|live-deals)\.json$/;
  const origFetch = root.fetch.bind(root);
  const cache = new Map();
  const stats = { hits: 0, warmCacheHits: 0, misses: 0, savedEstimatedBytes: 0 };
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

  async function openPersistCache() {
    try {
      if (!root.caches || typeof root.caches.open !== 'function') return null;
      return await root.caches.open(CACHE_NAME);
    } catch { return null; }
  }

  async function readPersist(key, now) {
    const c = await openPersistCache();
    if (!c) return null;
    try {
      const hit = await c.match(key);
      if (!hit) return null;
      const savedAt = Number(hit.headers.get('x-t1-cached-at') || 0);
      const savedVer = hit.headers.get('x-t1-build-ver') || '';
      const curVer = String(root.__bcBuildVersion || '');
      if (!savedAt || (now - savedAt) >= PERSIST_TTL_MS || (curVer && savedVer && curVer !== savedVer)) {
        await c.delete(key);
        return null;
      }
      const text = await hit.text();
      const headers = new Headers();
      headers.set('content-type', hit.headers.get('content-type') || 'application/json; charset=utf-8');
      return { text, bytes: text.length, status: hit.status, statusText: hit.statusText || 'OK', headers };
    } catch { return null; }
  }

  async function writePersist(key, entry, now) {
    const c = await openPersistCache();
    if (!c) return;
    try {
      const headers = new Headers(entry.headers);
      headers.set('x-t1-cached-at', String(now));
      headers.set('x-t1-build-ver', String(root.__bcBuildVersion || ''));
      await c.put(key, new Response(entry.text, { status: entry.status, statusText: entry.statusText, headers }));
    } catch { /* Quota full or private mode — degrade silently to network. */ }
  }

  function installDedupe() {
    root.fetch = function (input, init) {
      const key = cacheKey(input, init);
      if (!key) return origFetch(input, init);

      const now = Date.now();
      const existing = cache.get(key);
      if (existing && (now - existing.createdAt) < MEM_TTL_MS) {
        stats.hits++;
        return existing.promise.then((out) => {
          if (!out || !out.entry) return origFetch(input, init);
          stats.savedEstimatedBytes += out.entry.bytes;
          return makeResponse(out.entry);
        });
      }

      const promise = (async () => {
        const persisted = await readPersist(key, now);
        if (persisted) {
          stats.warmCacheHits++;
          stats.savedEstimatedBytes += persisted.bytes;
          const timer = setTimeout(() => {
            if (cache.get(key)?.promise === promise) cache.delete(key);
          }, MEM_TTL_MS);
          if (timer && typeof timer.unref === 'function') timer.unref();
          return { entry: persisted };
        }
        stats.misses++;
        const res = await origFetch(input, init);
        if (!res || !res.ok) {
          cache.delete(key);
          return { raw: res };
        }
        const text = await res.text();
        const headers = new Headers();
        const ct = res.headers && res.headers.get && res.headers.get('content-type');
        headers.set('content-type', ct || 'application/json; charset=utf-8');
        const entry = { text, bytes: text.length, status: res.status, statusText: res.statusText || 'OK', headers };
        void writePersist(key, entry, now);
        const timer = setTimeout(() => {
          if (cache.get(key)?.promise === promise) cache.delete(key);
        }, MEM_TTL_MS);
        if (timer && typeof timer.unref === 'function') timer.unref();
        return { entry };
      })().catch((err) => {
        cache.delete(key);
        throw err;
      });

      cache.set(key, { createdAt: now, promise });
      return promise.then((out) => (out.entry ? makeResponse(out.entry) : out.raw));
    };
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { cacheKey, installDedupe, ALLOW_RE, MEM_TTL_MS, PERSIST_TTL_MS, CACHE_NAME };
  }
  installDedupe();
})(globalThis);
