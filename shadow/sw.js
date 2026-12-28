// Shadow app: keeps the page and hologram available offline; live data always comes from the network.
const CACHE = 'shadow-v16';
const BASE = new URL(self.registration.scope).pathname;
const SHELL = ['./', './index.html', './wraith-points.bin?v=2', './look.css?v=1', './look.js?v=1', './manifest.webmanifest', './icon-192-v2.png?v=2', './icon-512-v2.png?v=2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('shadow-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.searchParams.has('check')) return; // server calls and update checks go straight to the network
  // Pages always check the server for a newer copy (never a stale browser copy), so updates show up on the next open
  const page = e.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  const req = page ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request;
  // Only a good answer replaces the saved copy. A server error (e.g. a 503 while GitHub Pages deploys) shows the saved
  // copy instead, so one hiccup can never turn the next offline open into an error page (same guard as music/sw.js v44).
  e.respondWith(fetch(req).then(async (res) => {
    if (res.status >= 500) { const saved = await caches.match(e.request).catch(() => null); return saved || res; }
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request)));
});

// ── Notifications from Shadow (sent by The Net worker) ──
self.addEventListener('push', (e) => {
  let msg = {};
  try { msg = e.data ? e.data.json() : {}; } catch { msg = { title: 'Shadow', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(msg.title || 'Shadow', {
    body: msg.body || '', tag: msg.tag || undefined,
    icon: BASE + 'icon-192-v2.png?v=2', badge: BASE + 'icon-192-v2.png?v=2',
    data: { url: msg.url || './' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(String(e.notification.data?.url || './').replace(/^\//, ''), self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    for (const w of wins) if ('focus' in w) return w.focus();
    return self.clients.openWindow(url);
  }));
});
