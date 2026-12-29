// حاسبة النقدية الذكية Pro — Offline 100%
// لا يفعّل أي تحديث إلا بعد تنزيل كل ملفات النسخة الجديدة بنجاح،
// حتى لا تختلط ملفات نسختين أو يفتح التطبيق ناقصاً من دون إنترنت.
const APP_VERSION = '6.8.4';
const CACHE_PREFIX = 'cash-calc-v';
const CACHE_NAME = `${CACHE_PREFIX}${APP_VERSION}`;
const APP_SHELL = './index.html';

// كل ما يحتاجه التطبيق فعلياً بعد أول تثبيت ناجح.
// المسارات هنا من دون ?v= لأن المطابقة أدناه تتجاهل اختلاف رقم الإصدار
// في الرابط، فتشتغل الروابط القديمة والجديدة من نفس النسخة المخزنة.
const PRECACHE_URLS = [
    './',
    './index.html',
    './style.css',
    './features.css',
    './advanced.css',
    './vault.css',
    './sync.css',
    './script.js',
    './indexes.js',
    './features.js',
    './advanced.js',
    './vault.js',
    './sync.js',
    './qr.js',
    './firebase-messaging-sw.js',
    './manifest.json',
    './version.json',
    './notifications.json',
    './libs/cairo.css',
    './libs/font-awesome.min.css', // الخطوط مضمنة base64 جوه CSS، فمفيش ملفات webfonts منفصلة
    './libs/sweetalert2.all.min.js',
    './libs/chart.umd.min.js',
    './libs/html2canvas.min.js',
    './icons/icon-72.png',
    './icons/icon-96.png',
    './icons/icon-128.png',
    './icons/icon-144.png',
    './icons/icon-152.png',
    './icons/icon-192.png',
    './icons/icon-384.png',
    './icons/icon-512.png',
    './assets/denominations/200.svg',
    './assets/denominations/100.svg',
    './assets/denominations/50.svg',
    './assets/denominations/20.svg',
    './assets/denominations/10.svg',
    './assets/denominations/5.svg',
    './assets/denominations/1.svg',
    './assets/denominations/0.5.svg',
    './assets/denominations/0.25.svg'
];

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        // نجلب كل الملفات أولاً ونتحقق منها قبل كتابة أي ملف في كاش النسخة
        // الجديدة. لو انقطع النت أو نقص ملف، يفشل التثبيت وتبقى النسخة
        // القديمة الكاملة شغالة كما هي.
        const responses = await Promise.all(PRECACHE_URLS.map(async url => {
            const response = await fetch(new Request(url, { cache: 'reload' }));
            if (!response || !response.ok) {
                throw new Error(`Offline precache failed: ${url} (${response ? response.status : 'no response'})`);
            }
            return [url, response];
        }));

        const cache = await caches.open(CACHE_NAME);
        await Promise.all(responses.map(([url, response]) => cache.put(url, response)));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const cacheNames = await caches.keys();
        await Promise.all(
            cacheNames
                // نحذف كاشات هذا التطبيق القديمة فقط، ولا نمس كاش أي تطبيق
                // آخر على نفس نطاق GitHub Pages.
                .filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
                .map(name => caches.delete(name))
        );
        await self.clients.claim();
    })());
});

async function matchAppCache(request) {
    const cache = await caches.open(CACHE_NAME);
    return cache.match(request, { ignoreSearch: true });
}

async function networkFirstMetadata(event) {
    const cache = await caches.open(CACHE_NAME);
    try {
        const response = await fetch(new Request(event.request.url, { cache: 'no-store' }));
        if (response && response.ok) {
            const url = new URL(event.request.url);
            await cache.put(`./${url.pathname.split('/').pop()}`, response.clone());
        }
        return response;
    } catch (error) {
        const cached = await matchAppCache(event.request);
        if (cached) return cached;
        return new Response('{}', {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
    }
}

self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET') return;

    let url;
    try {
        url = new URL(request.url);
    } catch (error) {
        return;
    }

    // الروابط الخارجية اختيارية بطبيعتها (واتساب/سعر صرف مباشر) ولا تدخل
    // في تشغيل التطبيق الأساسي، فلا نعترضها ولا نخزن ردودها.
    if (url.origin !== self.location.origin) return;

    if (url.pathname.endsWith('/version.json') || url.pathname.endsWith('/notifications.json')) {
        event.respondWith(networkFirstMetadata(event));
        return;
    }

    // فتح التطبيق: من الكاش أولاً دائماً. التحديث يصل كنسخة كاملة عبر
    // Service Worker جديد، ولا نخلط HTML جديداً بملفات قديمة.
    if (request.mode === 'navigate') {
        event.respondWith((async () => {
            const cached = await matchAppCache(APP_SHELL);
            if (cached) return cached;
            try {
                const response = await fetch(request);
                if (response && response.ok) {
                    const cache = await caches.open(CACHE_NAME);
                    await cache.put(APP_SHELL, response.clone());
                }
                return response;
            } catch (error) {
                return new Response('التطبيق غير مخزن بعد على هذا الجهاز. افتحه مرة واحدة بالإنترنت ثم سيعمل أوفلاين بالكامل.', {
                    status: 503,
                    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
                });
            }
        })());
        return;
    }

    // كل ملفات التطبيق: Cache First من دون إعادة تحقق في الخلفية،
    // حتى لا تتغير ملفات النسخة الحالية من تحتها.
    event.respondWith((async () => {
        const cached = await matchAppCache(request);
        if (cached) return cached;

        try {
            const response = await fetch(request);
            if (response && response.ok && response.type === 'basic') {
                const cache = await caches.open(CACHE_NAME);
                await cache.put(request, response.clone());
            }
            return response;
        } catch (error) {
            return new Response('', { status: 504, statusText: 'Offline resource unavailable' });
        }
    })());
});

self.addEventListener('message', event => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});


// إشعارات Web Push الاحتياطية لو وصلت للـService Worker الأساسي.
// إشعارات Firebase نفسها بتشتغل من firebase-messaging-sw.js المنفصل،
// حتى مكتبات Firebase الخارجية ما تعطلش فتح التطبيق أوفلاين.
self.addEventListener('push', event => {
    let payload = {};
    try { payload = event.data ? event.data.json() : {}; } catch (error) {
        payload = { body: event.data ? event.data.text() : '' };
    }
    const notification = payload.notification || {};
    const data = payload.data || {};
    const title = String(notification.title || data.title || payload.title || 'حاسبة النقدية').slice(0, 120);
    const body = String(notification.body || data.body || payload.body || 'فيه تحديث جديد في الخزنة.').slice(0, 500);
    event.waitUntil(self.registration.showNotification(title, {
        body,
        icon: './icons/icon-192.png',
        badge: './icons/icon-72.png',
        data: { url: data.url || payload.url || './index.html' }
    }));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    const fallback = new URL('./index.html', self.registration.scope);
    let target = fallback.href;
    try {
        const url = new URL((event.notification.data && event.notification.data.url) || fallback.href, fallback.href);
        if (url.origin === self.location.origin && url.pathname.startsWith(new URL('./', self.registration.scope).pathname)) target = url.href;
    } catch (error) { /* نستخدم صفحة التطبيق */ }
    event.waitUntil((async () => {
        const appRoot = new URL('./', self.registration.scope).pathname;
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
