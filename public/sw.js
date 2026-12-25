// Network first, so a new deploy shows up at once; cache is only the offline fallback.
const CACHE = 'shadelink-v76';
const SHELL = ['/', '/app.js', '/premium.js', '/premium.css', '/ui.css', '/ui.js', '/arena.js', '/gameui.js', '/race.js', '/g3.js', '/escape.js', '/social.js', '/bangla.js', '/pwa.js', '/style.css', '/logo.png', '/icon-192.png', '/manifest.json', '/offline.html'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const { request } = e;
  const url = new URL(request.url);
  // private data and live connections are never cached
  if (request.method !== 'GET' || url.origin !== location.origin ||
      /^\/(api|uploads|socket\.io)\//.test(url.pathname)) return;
  e.respondWith(fetch(request).then(res => {
    if (res.ok && SHELL.includes(url.pathname)) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(c => c.put(url.pathname, copy)));
    }
    return res;
  }).catch(async () => (request.mode === 'navigate'
    ? await caches.match('/offline.html')
    : await caches.match(request)) || Response.error()));
});

self.addEventListener('push', e => {
  const { title, body } = e.data?.json() || {};
  e.waitUntil(self.registration.showNotification(title || 'ShadeLink', { body, icon: '/icon-192.png', tag: title }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then(w => (w[0] ? w[0].focus() : clients.openWindow('/'))));
});
