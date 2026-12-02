// Service worker for Firebase Cloud Messaging background notifications
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { title: 'PARENTAL ACCESS Alert', body: event.data.text() } };
  }

  const notification = payload.notification || {};
  const data = payload.data || {};
  const title = notification.title || data.title || 'PARENTAL ACCESS Alert';
  const body = notification.body || data.body || 'Check your family dashboard for details.';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/assets/branding/parental-access-icon.png',
      badge: '/assets/branding/parental-access-icon.png',
      tag: data.event_type || 'parental-access-alert',
      data,
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('/');
      }
      return undefined;
    })
  );
});
