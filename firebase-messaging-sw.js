/* حاسبة النقدية — Firebase Cloud Messaging Web Push
 * ملف منفصل عن Service Worker التطبيق الأساسي حتى يفضل تشغيل التطبيق
 * أوفلاين 100% من غير اعتماد على مكتبات Firebase الخارجية.
 * تفعيل الإشعارات وحفظ التوكن شغالين، لكن الإرسال التلقائي من سيرفر
 * لسه مش مفعّل لأن Cloud Functions تحتاج خطة Blaze المدفوعة.
 */
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyCUmTsa2z1-m3BGwP7TNRRnzeE1k11p0nY',
  authDomain: 'cash-counter-money.firebaseapp.com',
  projectId: 'cash-counter-money',
  messagingSenderId: '32295095996',
  appId: '1:32295095996:web:77fb2e31b917c37ba18ab9'
});

const messaging = firebase.messaging();

function appRootUrl() {
  const scope = new URL(self.registration.scope);
  scope.pathname = scope.pathname.replace(/firebase-cloud-messaging-push-scope\/?$/, '');
  scope.search = ''; scope.hash = '';
  return scope;
}
function appUrl(rawUrl) {
  const appRoot = appRootUrl();
  const fallback = new URL('index.html', appRoot);
  try {
    const url = new URL(rawUrl || fallback.href, fallback.href);
    if (url.origin !== self.location.origin || !url.pathname.startsWith(appRoot.pathname)) return fallback.href;
    return url.href;
  } catch (error) {
    return fallback.href;
  }
}

messaging.onBackgroundMessage(payload => {
  // لو الرسالة فيها notification، Firebase بيعرضها تلقائياً؛ العرض اليدوي
  // هنا لرسائل data فقط حتى ما يحصلش إشعار مكرر.
  if (payload && payload.notification) return;
  const data = (payload && payload.data) || {};
  const title = String(data.title || 'حاسبة النقدية').slice(0, 120);
  const body = String(data.body || 'فيه تحديث جديد في الخزنة.').slice(0, 500);
  self.registration.showNotification(title, {
    body,
    icon: new URL('icons/icon-192.png', appRootUrl()).href,
    badge: new URL('icons/icon-72.png', appRootUrl()).href,
    data: { url: appUrl(data.url) }
  });
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = appUrl(event.notification.data && event.notification.data.url);
  event.waitUntil((async () => {
    const appRoot = appRootUrl().pathname;
    const windows = (await clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .filter(client => { try { return new URL(client.url).pathname.startsWith(appRoot); } catch (error) { return false; } });
    for (const client of windows) {
      if (client.url === target && 'focus' in client) return client.focus();
    }
    if (windows.length && 'navigate' in windows[0] && 'focus' in windows[0]) {
      await windows[0].navigate(target);
      return windows[0].focus();
    }
    return clients.openWindow(target);
  })());
});
