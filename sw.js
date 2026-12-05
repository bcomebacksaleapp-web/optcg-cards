// Service worker: keeps the app's files on the device so it opens offline after the first visit.
// BUMP `VERSION` every time any cached file changes, otherwise installed copies keep the old files.
const VERSION = 'optcg-v10';
const FILES = [
  './', './index.html', './style.css', './app.js', './combo.js', './cloud.js', './tiers-leader.json', './cards.json', './decks-meta.json',
  './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first (fresh files whenever online); fall back to cache when offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // ไฟล์จากโดเมนอื่น (รูปการ์ด, Firebase) ปล่อยเบราว์เซอร์จัดการเอง — ห้ามตอบด้วย index.html ที่แคชไว้
  if (new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // same-origin: ข้าม HTTP cache (GitHub Pages แคช 10 นาที) ให้ได้ไฟล์ใหม่จริง
    fetch(e.request, new URL(e.request.url).origin === location.origin ? { cache: 'no-cache' } : {})
      .then((res) => {
        if (res.ok && new URL(e.request.url).origin === location.origin) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('./index.html')))
  );
});
