// Music app: the page itself works offline. Your songs/videos live in the app's own phone storage (IndexedDB), not in this cache.
const CACHE = 'music-v60';
// cache: 'reload' on install: never fill a new shell from the browser's HTTP cache (an older index.html would mix versions).
const SHELL = ['./', './index.html', './app.js?v=60', './shard.webp', './look.css?v=1', './look.js?v=1', './importer.js?v=58', './zipImport.js?v=3', './shortcutParse.js?v=1', './manifest.webmanifest?v=4', './icon-192.png?v=4', './icon-512.png?v=4', './icon-180.png?v=4'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(new URL(u, location.href), { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('music-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
// v44: a page asks how many windows of this app are open (it compares that with the tabs holding a "bd-tab:" lock to
// tell whether an older version is still open). Only windows showing the app itself count; nothing else is reported.
self.addEventListener('message', (e) => {
  if (e.data?.bd !== 'windows' || !e.ports?.[0]) return;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((cs) => e.ports[0].postMessage({ windows: cs.filter((c) => { const u = new URL(c.url); u.search = u.hash = ''; return [self.registration.scope, self.registration.scope + 'index.html'].includes(u.href); }).length }))
    .catch(() => e.ports[0].postMessage({ windows: null })));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.includes('/music/')) return;   // Supabase, blobs, other apps: straight through
  if (url.pathname.includes('/music/seekcheck')) return;   // the sound check's own files: always straight from the network
  // Local album and multi-file paste must also work on a stalled link.
  // Match the exact installed shell version, never a different query.
  const localReader = SHELL.some(path =>
    (path.startsWith('./zipImport.js?') || path.startsWith('./shortcutParse.js?')) &&
    new URL(path, self.registration.scope).href === url.href);
  if (localReader) {
    const usable = r => r?.status === 200 && !r.redirected &&
      /^(text|application)\/(java|ecma)script(?:;|$)/i.test(r.headers.get('Content-Type') || '');
    e.respondWith((async () => {
      try {
        const hit = await caches.match(url.href, { cacheName: CACHE });
        if (usable(hit)) return hit;
      } catch { /* cache unavailable, try the requested version */ }
      const response = await fetch(e.request);
      if (usable(response)) {
        const copy = response.clone();
        e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}));
      }
      return response;
    })());
    return;
  }
  // The importer is immutable for a given version. Never reuse a different version.
  const moduleURL = new URL('./importer.js?v=58', self.registration.scope);
  if (url.pathname === moduleURL.pathname && url.searchParams.get('v') === '58') {
    e.respondWith(caches.match(moduleURL.href, { cacheName: CACHE }).catch(() => null)
      .then(hit => hit || fetch(e.request)));
    return;
  }
  const page = e.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  const req = page ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request;
  const shell = SHELL.some(path => new URL(path, self.registration.scope).href === url.href);
  e.respondWith(fetch(req).then(async (res) => {
    if (shell && res.status >= 500) {
      const saved = await caches.match(url.href, {cacheName:CACHE}).catch(() => null);
      return saved || res;
    }
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return res; })
    .catch(() => caches.match(e.request).then((m) => m || (page ? caches.match('./index.html') : undefined))));
});
