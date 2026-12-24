// Çevrimdışı çalışma: uygulama dosyaları önbellekte, metin listesi önce internetten.
const CACHE = 'seslioku-__SURUM__';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/extract.js', 'js/parse.js', 'js/speak.js',
  'manifest.webmanifest', 'img/icon.svg', 'img/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Uzun ses dosyası parça parça (Range) istenirken araya girme; tam indirilen hâli aşağıda saklanır
  if (url.pathname.includes('/ses/tam-') && e.request.headers.has('range')) return;
  const fresh = url.pathname.endsWith('/liste.json') || e.request.mode === 'navigate';
  if (fresh) {
    // Önce internet, yoksa önbellek
    e.respondWith(fetch(e.request).then(r => {
      const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
    return;
  }
  // Önce önbellek, yoksa internet (ve sakla)
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  })));
});
