// Offline support. The app shell is cached on install; price data is served from cache straight
// away and refreshed in the background, so the app opens instantly even on weak signal.
const SHELL = 'basket-shell-v7';
const DATA = 'basket-data';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'fonts/Archivo.woff2', 'icon.svg', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('basket-shell') && k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return; // store images go straight to the network
  if (url.pathname.includes('/data/')) {
    // Stale-while-revalidate: answer from cache, update it for next time.
    e.respondWith(caches.open(DATA).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      const fresh = fetch(e.request).then((res) => { if (res.ok) c.put(e.request, res.clone()); return res; }).catch(() => hit);
      return hit || fresh;
    }));
    return;
  }
  // App shell: network first so updates land, cache when offline.
  e.respondWith(fetch(e.request).then((res) => {
    const copy = res.clone();
    caches.open(SHELL).then((c) => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request)));
});
