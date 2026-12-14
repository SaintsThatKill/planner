// Music app: the page itself works offline. Your songs/videos live in the app's own phone storage (IndexedDB), not in this cache.
const CACHE = 'music-v16';
const SHELL = ['./', './index.html', './app.js?v=16', './manifest.webmanifest?v=4', './icon-192.png?v=4', './icon-512.png?v=4', './icon-180.png?v=4'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('music-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.includes('/music/')) return;   // Supabase, blobs, other apps: straight through
  const page = e.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  const req = page ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request;
  e.respondWith(fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return res; })
    .catch(() => caches.match(e.request).then((m) => m || (page ? caches.match('./index.html') : undefined))));
});
