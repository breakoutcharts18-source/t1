/* Breakout Charts — Offline-resilient, bounded-latency app shell. */
const CACHE = 'bc-shell-v19';
const STATIC_ASSETS = ['./index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.allSettled(STATIC_ASSETS.map(url => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('bc-shell-') && key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isHtmlOrNav = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');
  const isData = url.pathname.endsWith('.json') || url.pathname.includes('/data/');
  const isAppCode = /\\.(?:js|mjs|css)$/.test(url.pathname);

  if (isHtmlOrNav || isData || isAppCode) {
    event.respondWith((async () => {
      const controller = new AbortController();
      const timeoutMs = isHtmlOrNav ? 4500 : 9000;
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(req, { cache: 'no-cache', signal: controller.signal });
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
        }
        return response;
      } catch {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (isHtmlOrNav) {
          const shell = await caches.match(new URL('index.html', self.registration.scope).href);
          if (shell) return shell;
        }
        return Response.error();
      } finally {
        clearTimeout(timer);
      }
    })());
    return;
  }

  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
