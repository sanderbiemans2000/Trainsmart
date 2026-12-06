const CACHE = 'trainsmart-v2';
const FILES = ['./', './index.html', './manifest.webmanifest'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => k.startsWith('trainsmart-') && k !== CACHE)
        .map(k => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' ||
      !FILES.some(f => new URL(f, self.registration.scope).href === e.request.url)) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
