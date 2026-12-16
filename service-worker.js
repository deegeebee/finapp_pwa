// Built: 2026-12-16T20:00:00Z
// App-spezifisches Präfix: alle Apps unter deegeebee.github.io teilen sich
// denselben Cache Storage. Beim Aufräumen nur eigene Caches löschen.
const CACHE_PREFIX = 'finapp-';
const CACHE = CACHE_PREFIX + '2026-12-16T20:00:00Z';
const ASSETS = [
  '.', 'index.html', 'styles.css', 'app.js', 'vault.js', 'lock.js',
  'manifest.json', 'icon-192.png', 'icon-512.png', 'chart.umd.js',
  'zip.min.js', 'csvzip.js'
];

self.addEventListener('install', e => {
  // cache: 'reload' umgeht den HTTP-Cache des Browsers (GitHub Pages: max-age=600),
  // damit ein neuer Service Worker nicht die alten Dateien erneut einlagert.
  e.waitUntil(caches.open(CACHE).then(c =>
    c.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' })))
  ));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  e.respondWith(
    caches.open(CACHE).then(cache =>
      cache.match(e.request).then(cached => {
        const networkFetch = fetch(e.request).then(response => {
          if (response && response.status === 200 && response.type === 'basic') {
            cache.put(e.request, response.clone());
          }
          return response;
        }).catch(() => cached);
        return cached || networkFetch;
      })
    )
  );
});
