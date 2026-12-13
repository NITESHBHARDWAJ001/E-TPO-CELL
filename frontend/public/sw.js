/* Web Push service worker. Shows server-sent notifications and opens the in-app link on click. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: 'E-TPO', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(String(d.title || 'E-TPO'), {
    body: d.body || undefined,
    tag: d.tag || d.type || undefined,
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    data: { link: typeof d.link === 'string' ? d.link : '/app' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only same-origin app paths are ever opened.
  const raw = event.notification.data && event.notification.data.link;
  const path = typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/app';
  const url = new URL(path, self.location.origin).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).origin === self.location.origin && 'focus' in c) { await c.focus(); if ('navigate' in c) await c.navigate(url); return; }
    }
    await self.clients.openWindow(url);
  })());
});
