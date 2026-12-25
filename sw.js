/* Breakout Charts — Offline-Resilient Service Worker */
const CACHE = 'bc-shell-v19';
const STATIC_ASSETS = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => Promise.allSettled(STATIC_ASSETS.map(u => cache.add(u)))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('bc-shell-') && k !== CACHE).map(k => caches.delete(k))))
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
  const isAppCode = /\.(?:js|mjs|css)$/.test(url.pathname);

  // Serve the last verified shell immediately on repeat visits, while
  // refreshing it in the background. This avoids blocking mobile navigation
  // on a slow GitHub Pages round-trip; the next navigation receives the update.
  if (isHtmlOrNav) {
    const update = fetch(req, { cache: 'no-cache' }).then(res => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
      }
      return res;
    });
    event.waitUntil(update.catch(() => {}));
    event.respondWith((async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      return cached || update;
    })());
    return;
  }

  // Network-first for app code and JSON so scripts and market data refresh promptly.
  if (isData || isAppCode) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Stale-while-revalidate for icons, manifest, and immutable static assets
  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req)
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
