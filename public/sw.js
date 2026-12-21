// Service Worker: App-Shell offline, API-Lesezugriffe mit Offline-Fallback, Push-Benachrichtigungen.
const VERSION = 'v4';
const SHELL_CACHE = `fp-shell-${VERSION}`;
const DATA_CACHE = `fp-data-${VERSION}`;
const SHELL = [
  '/', '/index.html', '/theme.js', '/css/styles.css', '/css/skin.css', '/css/motion.css', '/manifest.webmanifest',
  '/js/app.js', '/js/api.js', '/js/state.js', '/js/util.js', '/js/icons.js', '/js/ui.js', '/js/forms.js', '/js/charts.js', '/js/cache.js', '/js/push.js', '/js/onboarding.js', '/js/motion.js', '/js/morph.js',
  '/js/views/common.js', '/js/views/overview.js', '/js/views/transactions.js', '/js/views/planning.js', '/js/views/reports.js', '/js/views/settings.js',
  '/icons/icon.svg', '/icons/icon-192.png', '/icons/apple-touch-icon.png',
];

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

  // API: Netzwerk zuerst, bei Ausfall letzte bekannte Antwort (nur Lesezugriffe, keine Geheimnisse)
  if (url.pathname.startsWith('/api/')) {
    if (/\/(backup|export\.csv|session|settings|push\/.*)$/.test(url.pathname)) return;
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

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/index.html')));
    return;
  }

  // Statische Dateien: Netzwerk zuerst (Updates kommen sofort an), offline aus dem Cache
  e.respondWith(
    fetch(req)
      .then((res) => { if (res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(req, copy)); } return res; })
      .catch(() => caches.match(req)),
  );
});

// ---------- Push ----------
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(data.title || 'Finanzplaner', {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge.png',
    tag: data.tag || undefined,
    renotify: !!data.tag,
    lang: 'de',
    data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    for (const c of list) {
      if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
        await c.focus();
        if ('navigate' in c) { try { await c.navigate(target); } catch { /* ignorieren */ } }
        return;
      }
    }
    return self.clients.openWindow(target);
  }));
});
