// ===== رقم الإصدار ونظام الـ Cache - غيّره مع كل تحديث رئيسي =====
const APP_VERSION = '6.4.9';
const CACHE_NAME = `cash-calc-v${APP_VERSION}`;

const STATIC_ASSETS = [
    './index.html?v=' + APP_VERSION,
    './style.css?v=' + APP_VERSION,
    './script.js?v=' + APP_VERSION,
    './features.css?v=' + APP_VERSION,
    './indexes.js?v=' + APP_VERSION,
    './features.js?v=' + APP_VERSION,
    './advanced.css?v=' + APP_VERSION,
    './advanced.js?v=' + APP_VERSION,
    './manifest.json?v=' + APP_VERSION,
    './icons/icon-192.png?v=' + APP_VERSION,
    './libs/cairo.css',
    './libs/font-awesome.min.css',
    './libs/sweetalert2.all.min.js',
    './webfonts/cairo-900.woff2',
    './assets/denominations/200.svg?v=' + APP_VERSION,
    './assets/denominations/100.svg?v=' + APP_VERSION,
    './assets/denominations/50.svg?v=' + APP_VERSION,
    './assets/denominations/20.svg?v=' + APP_VERSION,
    './assets/denominations/10.svg?v=' + APP_VERSION,
    './assets/denominations/5.svg?v=' + APP_VERSION,
    './assets/denominations/1.svg?v=' + APP_VERSION,
    './assets/denominations/0.5.svg?v=' + APP_VERSION,
    './assets/denominations/0.25.svg?v=' + APP_VERSION
];

// ===== تثبيت Service Worker - يفعّل ويخزن كافة الأصول أوفلاين 100% =====
self.addEventListener('install', event => {
    console.log(`[SW v${APP_VERSION}] 🚀 تثبيت Service Worker الجديد...`);
    // التخطي الفوري للانتظار لتفعيل الكود الجديد فوراً
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => Promise.allSettled(
            STATIC_ASSETS.map(url => cache.add(new Request(url, { cache: 'reload' })))
        ))
    );
});

// ===== تفعيل - تنظيف الكاش القديم بالكامل واستلام التحكم فوراً =====
self.addEventListener('activate', event => {
    console.log(`[SW v${APP_VERSION}] ⚡ تفعيل الخدمة وتنظيف الكاش القديم...`);
    event.waitUntil(
        caches.keys().then(cacheNames => {
            return Promise.all(
                cacheNames
                    .filter(name => name !== CACHE_NAME)
                    .map(name => {
                        console.log(`[SW v${APP_VERSION}] 🗑️ حذف كاش قديم:`, name);
                        return caches.delete(name);
                    })
            );
        }).then(() => {
            console.log(`[SW v${APP_VERSION}] 🎯 استلام التحكم الفوري (clients.claim)`);
            return self.clients.claim();
        })
    );
});

// ===== استراتيجيات جلب الموارد والتعامل مع الشبكة والكاش =====
self.addEventListener('fetch', event => {
    if (!event.request.url.startsWith('http')) return;
    if (event.request.method !== 'GET') return;

    const url = new URL(event.request.url);

    // 1. ملف فحص الإصدار والإشعارات السحابية (Network Only دائمًا مع منع الكاش تمامًا)
    if (url.pathname.includes('version.json') || url.pathname.includes('notifications.json')) {
        event.respondWith(
            fetch(new Request(event.request.url, { cache: 'no-store' }))
                .catch(() => caches.match(event.request))
        );
        return;
    }

    // 2. أسعار الصرف ومصادر الـ API الخارجية - Network First
    if (url.hostname.includes('exchangerate') || url.hostname.includes('api.')) {
        event.respondWith(
            fetch(event.request).catch(() => caches.match(event.request))
        );
        return;
    }

    // 3. الأيقونات والمانفيست والملفات الحيوية - Network First مع التحديث الفوري للكاش
    if (event.request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) {
        event.respondWith(
            fetch(new Request(event.request.url, { cache: 'no-cache' })).then(networkResponse => {
                if (networkResponse && networkResponse.status === 200) {
                    const clone = networkResponse.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(event.request, clone);
                        // تخزين النسخة المجردة من البارامترات أيضاً لضمان العمل Offline
                        const cleanUrl = url.origin + url.pathname;
                        if (cleanUrl !== event.request.url) {
                            cache.put(cleanUrl, networkResponse.clone());
                        }
                    });
                }
                return networkResponse;
            }).catch(() => {
                // إذا كان المستخدم Offline يقرأ من الكاش فوراً
                return caches.match(event.request).then(res => {
                    if (res) return res;
                    const cleanUrl = url.origin + url.pathname;
                    return caches.match(cleanUrl);
                });
            })
        );
        return;
    }

    // 4. باقي ملفات التطبيق (HTML, CSS, JS, Fonts, Libs) - Cache First فائق السرعة (0ms) مع Background Revalidation
    event.respondWith(
        caches.match(event.request).then(cachedResponse => {
            if (cachedResponse) {
                // تحديث صامت في الخلفية عند توفر اتصال
                fetch(event.request).then(networkResponse => {
                    if (networkResponse && networkResponse.status === 200) {
                        caches.open(CACHE_NAME).then(cache => cache.put(event.request, networkResponse));
                    }
                }).catch(() => { /* وضع عدم الاتصال */ });

                return cachedResponse;
            }

            // في حال لم يكن في الكاش، يجلبه من الشبكة ويخزنه
            return fetch(event.request).then(networkResponse => {
                if (networkResponse && (networkResponse.status === 200 || networkResponse.type === 'opaque')) {
                    const responseClone = networkResponse.clone();
                    caches.open(CACHE_NAME).then(cache => cache.put(event.request, responseClone));
                }
                return networkResponse;
            }).catch(() => {
                // في حالة التنقل الكامل وأوفلاين تام، العودة لـ index.html
                if (event.request.mode === 'navigate') {
                    return caches.match('./index.html').then(r => r || caches.match('./'));
                }
            });
        })
    );
});

// ===== استقبال الرسائل من الواجهة =====
self.addEventListener('message', event => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        console.log(`[SW v${APP_VERSION}] ⏭️ تنفيذ أمر SKIP_WAITING فوراً`);
        self.skipWaiting();
    }
});
