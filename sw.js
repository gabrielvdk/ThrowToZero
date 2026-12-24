const CACHE_NAME = 'throw-to-zero-v12';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-mark.svg',
  './src/styles.css',
  './src/fonts/figtree-latin.woff2',
  './src/fonts/figtree-latin-ext.woff2',
  './src/app.js',
  './src/input-modes.js',
  './src/dart.js',
  './src/icons.js',
  './src/x01.js',
  './src/cricket.js',
  './src/checkout.js',
  './src/bot.js',
  './src/engine.js',
  './src/storage.js',
  './src/wake-lock.js',
  './src/install.js',
  './icons/icon-192.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Network-first met offline cache-fallback: altijd nieuwste versie bij verbinding, werkt offline aan het bord.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
