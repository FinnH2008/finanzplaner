// Service Worker: App-Shell offline verfügbar machen, API-Antworten als Offline-Fallback zwischenspeichern.
const VERSION = 'v1';
const SHELL_CACHE = `fp-shell-${VERSION}`;
const DATA_CACHE = `fp-data-${VERSION}`;
const SHELL = ['/', '/index.html', '/app.js', '/styles.css', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  // API: immer zuerst Netzwerk, bei Ausfall letzte bekannte Antwort (nur Lesezugriffe)
  if (url.pathname.startsWith('/api/')) {
    if (/\/(backup|export\.csv|session)$/.test(url.pathname)) return;
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(DATA_CACHE).then((c) => c.put(req, copy)); }
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || new Response(JSON.stringify({ error: 'Offline – keine gespeicherten Daten' }), { status: 503, headers: { 'Content-Type': 'application/json' } }))),
    );
    return;
  }

  // Seitenaufrufe: Netzwerk zuerst, sonst gecachte App-Shell
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/index.html')));
    return;
  }

  // Statische Dateien: Netzwerk zuerst (damit Updates sofort ankommen), offline aus dem Cache
  e.respondWith(
    fetch(req)
      .then((res) => { if (res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(req, copy)); } return res; })
      .catch(() => caches.match(req)),
  );
});
