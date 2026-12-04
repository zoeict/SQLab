/* SQL Lab v3.0 — 離線快取（與 Python Lab 分開） */
const CACHE_NAME = 'sql-lab-v3-1';
const ASSET_VER = '?v=3.3';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css' + ASSET_VER,
  './vendor/sql-wasm.js' + ASSET_VER,
  './vendor/sql-wasm.wasm',
  './js/config.js' + ASSET_VER,
  './js/data-db.js' + ASSET_VER,
  './js/data-questions.js' + ASSET_VER,
  './js/app.js' + ASSET_VER,
  './assets/icons/favicon-32x32.png',
  './assets/icons/icon-192.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('sql-lab-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // HTML／JS／CSS 一律網絡優先：上載新版後即時生效，離線時才用快取
  if (req.mode === 'navigate' || /\.(html|js|css)$/.test(url.pathname) || url.pathname.endsWith('/')) {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // Cache-first for versioned static assets
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).then((res) => {
      if (!res || !res.ok) return res;
      const copy = res.clone();
      caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
      return res;
    }))
  );
});
