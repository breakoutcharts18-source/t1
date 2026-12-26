/* Breakout Charts — Offline-resilient, version-aware application shell. */
const CACHE = 'bc-shell-v29';
const STATIC_ASSETS = ['./index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(STATIC_ASSETS.map(url => cache.add(url)));
    // The app shell references versioned modules. Cache those during install so
    // a first successful visit also becomes a complete offline-ready visit.
    try {
      const shell = await cache.match(new URL('index.html', self.registration.scope).href);
      if (shell) {
        const html = await shell.clone().text();
        const modules = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+\?v=[^"']+)["']/g)].map(match => match[1]);
        const version = (html.match(/__bcBuildVersion=["']([a-f0-9]{12})["']/) || [])[1];
        if (version) modules.push('./scripts/company_encyclopedia.js?v=' + version);
        await Promise.allSettled([...new Set(modules)].map(url => cache.add(url)));
      }
    } catch {}
    await self.skipWaiting();
  })());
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
  const isAppCode = /\.(?:js|mjs|css)$/.test(url.pathname);

  // The build SHA is part of every app-code URL. A cached version is therefore
  // immutable for this deployment and can be served immediately.
  if (isAppCode && url.searchParams.has('v')) {
    event.respondWith((async () => {
      const cached = await caches.match(req);
      if (cached) return cached;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const response = await fetch(req, { cache: 'no-cache', signal: controller.signal });
        if (response.ok) {
          const cache = await caches.open(CACHE);
          const keys = await cache.keys();
          await Promise.all(keys.filter(key => {
            const old = new URL(key.url);
            return old.pathname === url.pathname && old.searchParams.has('v') && old.searchParams.get('v') !== url.searchParams.get('v');
          }).map(key => cache.delete(key)));
          await cache.put(req, response.clone());
        }
        return response;
      } finally {
        clearTimeout(timer);
      }
    })());
    return;
  }

  // Serve the last verified shell immediately on repeat visits and refresh in
  // the background. Only root / index.html falls back to the cached index file.
  if (isHtmlOrNav) {
    const scopePath = new URL(self.registration.scope).pathname;
    const isRootShell = url.pathname === scopePath || url.pathname === scopePath + 'index.html' || url.pathname.endsWith('/');
    const update = fetch(req, { cache: 'no-cache' }).then(res => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
      }
      return res;
    });
    event.waitUntil(update.catch(() => {}));
    event.respondWith((async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;
      const shell = isRootShell ? await caches.match(new URL('index.html', self.registration.scope).href) : null;
      return shell || update;
    })());
    return;
  }

  // Network-first for mutable market data and unversioned app assets, with a
  // bounded wait and a last verified offline copy.
  if (isData || isAppCode) {
    event.respondWith((async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const response = await fetch(req, { cache: 'no-cache', signal: controller.signal });
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
        }
        return response;
      } catch {
        return await caches.match(req) || Response.error();
      } finally {
        clearTimeout(timer);
      }
    })());
    return;
  }

  // Stale-while-revalidate for icons, manifest, and immutable static assets.
  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req)
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
