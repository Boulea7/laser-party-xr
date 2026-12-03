// sw.js — optional offline app-shell cache for the Laser Party phone PWA.
// Registered only on secure contexts (HTTPS or localhost/127.0.0.1) by app.js.
// The game itself needs the relay WebSocket; this cache only makes the shell
// load instantly and survive a brief network blip. Bump CACHE on releases.

const CACHE = 'laser-party-phone-v1';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/phone.css',
  './js/app.js',
  './js/store.js',
  './js/screens.js',
  './js/net.js',
  './js/protocol.js',
  './js/cooldown.js',
  './js/patterns.js',
  './js/i18n.js',
  './js/haptics.js',
  './js/sfx.js',
  './js/tilt.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache WebSocket upgrades or relay API calls.
  if (url.pathname.startsWith('/ws') || url.pathname.startsWith('/api/')) return;

  // Network-first for navigations so updates land immediately; cache fallback
  // keeps the shell available offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Cache-first for versioned static assets, with network fill.
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
