/* Service Worker for Breakout Charts T1.
   Caches the static app shell and content-hashed asset bundles for instant loads & offline fallback.
   NEVER caches financial/market feeds, prices, or live EOD shards across updates; live data is always fresh. */

const CACHE_NAME = '__BC_CACHE_VERSION__';

const SHELL_ASSETS = __BC_PRECACHE_LIST__;

const DYNAMIC_PREFIXES = [
  '/eod/',
  '/data/',
  '/nse-health.json',
  '/research-health.json',
  '/alpha/reports/',
];

function isAssetFile(pathname) {
  return /\/assets\/(?:app\.[a-f0-9]+\.css|(?:app-core|chunk-[a-z0-9-]+)\.[a-f0-9]+\.js)$/i.test(pathname);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const urls = [...new Set(SHELL_ASSETS.filter(u => !/^\.\/$/.test(u)))];
    await Promise.allSettled(
      urls.map(async url => {
        try {
          const req = new Request(url, { cache: 'no-cache' });
          const res = await fetch(req);
          if (res.ok && !res.redirected) await cache.put(url, res);
        } catch {}
      })
    );
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(k => k.startsWith('bc-shell-') && k !== CACHE_NAME)
        .map(k => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return;

  // Never intercept or cache dynamic EOD shards, market feeds, or diagnostics.
  // The private viewer must never replace the cached terminal's index.html.
  if (/\/paper(?:\/|$)/.test(url.pathname)) return;
  if (DYNAMIC_PREFIXES.some(p => url.pathname.includes(p))) return;

  // Navigation requests: network-first with timeout so a fresh deploy updates index.html immediately, fallback to cached shell.
  if (req.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/')) {
    const isShellRoute = url.pathname.endsWith('/index.html') || url.pathname.endsWith('/');
    event.respondWith((async () => {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
      try {
        const opts = controller ? { cache: 'no-cache', signal: controller.signal } : { cache: 'no-cache' };
        const res = await fetch(req, opts);
        if (isShellRoute && res.ok && !res.redirected) {
          const cache = await caches.open(CACHE_NAME);
          cache.put('./index.html', res.clone()).catch(() => {});
        }
        return res;
      } catch {
        const cache = await caches.open(CACHE_NAME);
        return (isShellRoute && await cache.match('./index.html')) || Response.error();
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    })());
    return;
  }

  // Immutable content-hashed assets: cache-first, background revalidate / populate on miss.
  if (isAssetFile(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req, { ignoreSearch: false });
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res.ok && !res.redirected) cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch {
        return Response.error();
      }
    })());
    return;
  }

  // Other shell assets (manifest, icons, encyclopaedia fallback): stale-while-revalidate.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: true });
    const fetchPromise = fetch(req).then(res => {
      if (res.ok && !res.redirected) cache.put(req, res.clone()).catch(() => {});
      return res;
    }).catch(() => null);
    return cached || (await fetchPromise) || Response.error();
  })());
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
