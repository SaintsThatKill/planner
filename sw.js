// Offline support: keep the app's files cached so it opens without signal.
// Data requests to Supabase always go to the network (the app keeps its own copy).
const CACHE = 'planner-1797243529';
// Works from any folder (e.g. /planner/ on GitHub Pages)
const BASE = new URL(self.registration.scope).pathname;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([BASE, BASE + 'index.html'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('planner-') && k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.hostname.endsWith('supabase.co')) return;

  // Built app files have unique names, so a cached copy is always right.
  if (url.origin === location.origin && url.pathname.startsWith(BASE + 'assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
      return res;
    })));
    return;
  }

  // Everything else (pages, icons, manifest, fonts): network first, cached copy when offline.
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? BASE + 'index.html' : req, copy));
      }
      return res;
    }).catch(() => caches.match(req.mode === 'navigate' ? BASE + 'index.html' : req))
  );
});

// ── Phone notifications from The Net worker ──
self.addEventListener('push', (e) => {
  let msg = {};
  try { msg = e.data ? e.data.json() : {}; } catch { msg = { title: 'Planner', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(msg.title || 'Planner', {
    body: msg.body || '',
    tag: msg.tag || undefined,
    icon: BASE + 'icon-192-v2.png?v=4',
    badge: BASE + 'icon-192-v2.png?v=4',
    data: { url: msg.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(String(e.notification.data?.url || '/').replace(/^\//, ''), self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    for (const w of wins) if ('focus' in w) { w.postMessage({ type: 'open', url }); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
