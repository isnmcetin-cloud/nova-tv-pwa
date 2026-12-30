// NOVA TV Service Worker — App Shell Only (Relative Scope Ready)
// Strictly NEVER caches or intercepts media streams (.m3u8, .ts, .mp4, .mkv) or IPTV API requests.

const CACHE_NAME = 'nova-tv-shell-v2';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/nova-icon.svg',
  './icons/icon-192.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never intercept cross-origin requests (IPTV servers, streams, logos)
  if (url.origin !== self.location.origin) return;
  // Never cache media extensions, Xtream API paths, or credential query parameters
  if (
    /\.(m3u8?|ts|mp4|mkv|webm|aac|mp3)$/i.test(url.pathname) ||
    /player_api\.php|get\.php|xmltv\.php/i.test(url.pathname) ||
    url.searchParams.has('password') ||
    url.searchParams.has('username')
  ) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => undefined);
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
  );
});
