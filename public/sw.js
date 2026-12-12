// App-shell cache: the UI opens offline; rooms of course need the network.
const CACHE = 'baham-v9';
const SHELL = ['/', '/index.html', '/css/app.css', '/manifest.webmanifest', '/icon.svg',
  '/js/app.js', '/js/ui.js', '/js/format.js', '/js/ws.js', '/js/id3.js', '/js/player.js', '/js/history.js', '/js/settings.js',
  '/js/visualizer.js', '/js/social.js', '/js/host.js', '/js/listener.js', '/js/keepawake.js', '/fonts/Vazirmatn.woff2',
  '/keepawake.webm', '/keepawake.mp4'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first (so deploys show up at once), cache as the offline fallback.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname === '/ws') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
