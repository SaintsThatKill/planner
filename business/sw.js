// Studio app: keeps the page and hologram available offline; live data always comes from the network.
const CACHE = 'studio-v42';
const BASE = new URL(self.registration.scope).pathname;
const SHELL = ['./', './index.html', './app.js?v=38', './extra.js?v=3', './look.css?v=1', './look.js?v=1', './zip.js?v=1', './zoom.js?v=1', './manifest.webmanifest', './icon-192.png?v=1', './icon-512.png?v=1'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('studio-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.searchParams.has('check')) return; // server calls and update checks go straight to the network
  // Pages always check the server for a newer copy (never a stale browser copy), so updates show up on the next open
  const page = e.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  const req = page ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request;
  e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; }).catch(() => caches.match(e.request)));
});

// ── Notifications from Shadow (sent by The Net worker) ──
self.addEventListener('push', (e) => {
  let msg = {};
  try { msg = e.data ? e.data.json() : {}; } catch { msg = { title: 'Saints//Studio', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(msg.title || 'Saints//Studio', {
    body: msg.body || '', tag: msg.tag || undefined,
    icon: BASE + 'icon-192.png?v=1', badge: BASE + 'icon-192.png?v=1',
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
