const CACHE_NAME = 'fordy-radio-v5';
const CORE_ASSETS = [
  './index.html',
  './jelly.html',
  './info.html',
  './manifest.json',
  './assets/style.css',
  './assets/pwa.js',
  './assets/app.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // Cache each resource independently so one optional/missing page does not
      // prevent the service worker from installing at all.
      .then((cache) => Promise.all(CORE_ASSETS.map((asset) =>
        cache.add(asset).catch((error) => console.warn('Precache skipped:', asset, error))
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((name) => name.startsWith('fordy-radio-') && name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Do not intercept cross-origin requests, radio APIs, or audio streams.
  // In particular, never cache /radio or /radio2 live responses.
  if (url.origin !== self.location.origin ||
      url.pathname.endsWith('/radio') ||
      url.pathname.endsWith('/radio2')) {
    return;
  }

  const isStaticAsset = /\.(?:css|js|png|jpe?g|webp|svg|woff2?|ico)$/i.test(url.pathname);
  if (isStaticAsset) {
    // Cache-first for static assets: avoids repeat downloads from GitHub Pages.
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)));
        }
        return response;
      }))
    );
    return;
  }

  // Network-first for HTML and other documents so deployments update promptly.
  event.respondWith(
    fetch(request).then((response) => {
      if (response.ok && url.origin === self.location.origin) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)));
      }
      return response;
    }).catch(() => caches.match(request))
  );
});
