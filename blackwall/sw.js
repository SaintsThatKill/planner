// Black Wall: the pages open offline; live data always comes from the network. publish.mjs fills in the version and file list.
const CACHE = 'blackwall-2d7dfd5b-i2';
const SHELL = ["./","./index.html","./connected.html","./chart.html","./intel.html","./app.js?v=2d7dfd5b","./chart.js?v=2d7dfd5b","./intelHost.js?v=2d7dfd5b","./gate.js?v=2d7dfd5b","./connected.js?v=2d7dfd5b","./app.js?account&v=2d7dfd5b","./look.css?v=1","./look.js?v=1","./manifest.webmanifest?v=2","./icon-192.png?v=2","./icon-180.png?v=2"];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('blackwall-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  const page = e.request.mode === 'navigate';
  const req = page ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request;
  const saved = () => caches.match(e.request, { ignoreSearch: page });
  e.respondWith(fetch(req).then(async (res) => {
    if (res.status >= 500) return (await saved()) || res;
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(page ? url.origin + url.pathname : e.request, copy)); }
    return res;
  }).catch(saved));
});
