(() => {
'use strict';
/*
 * مزامنة سحب الخزنة بين الموبايلات — Firebase Spark (مجاني، بلا بطاقة).
 * أوفلاين أولاً: البيانات المحلية لا تُحذف ولا تُستبدل بالكامل أبداً.
 * المزامنة تدمج كل يوم وكل سحبة لوحدها بالمراجعة revision، والحذف
 * ينتقل كعلامة deletedAt حتى لا ترجع سحبة محذوفة من جهاز آخر.
 * مبلغ البداية ومراجعة المدير في مستند private لا يقرأه الكاشير.
 */
const S = typeof window !== 'undefined' ? window.AppStorage : null;
const $ = id => document.getElementById(id);
const CONFIG_KEY = 'cashCloudSyncConfigV1';
const SESSION_KEY = 'cashCloudSyncSessionV1';
const ROLE_KEY = 'cashCloudSyncRoleV1';
const PUSH_TOKEN_KEY = 'cashPushTokenV1';
const PUSH_ENABLED_KEY = 'cashPushEnabledV1';
const PUSH_DEVICE_KEY = 'cashPushDeviceIdV1';
const PUSH_CLOUD_SIGNATURE_KEY = 'cashPushCloudSignatureV1';
// إعدادات تطبيق الويب العامة لمشروع Firebase Spark الخاص بحاسبة النقدية.
// دي مش كلمة سر؛ الحماية من تسجيل الدخول وقواعد Firestore. ربطها هنا
// بيخلي عمرو والكاشير ما يكتبوش Project ID أو API Key يدوياً.
const DEFAULT_FIREBASE_CONFIG = Object.freeze({
  apiKey:'AIzaSyCUmTsa2z1-m3BGwP7TNRRnzeE1k11p0nY',
  authDomain:'cash-counter-money.firebaseapp.com',
  projectId:'cash-counter-money',
  messagingSenderId:'32295095996',
  appId:'1:32295095996:web:77fb2e31b917c37ba18ab9'
});
const DEFAULT_VAPID_PUBLIC_KEY = 'BDZLj2cmZLKCRLM9X627sdl1-QA44Bm6SP8HfEE8sxsB_fn9YA9bSDF_WJzduXwcf6ZNg2xFRLJb7JoE5NHJOOc';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const parse = (k, f) => { try { const v = JSON.parse(S?.getItem(k) || ''); return v ?? f; } catch { return f; } };
const nowIso = () => new Date().toISOString();
const uid = () => 'cash-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));

const storedConfig = parse(CONFIG_KEY, {});
let config = {
  ...DEFAULT_FIREBASE_CONFIG,
  shopId:storedConfig.shopId || '', shopName:storedConfig.shopName || '',
  displayName:storedConfig.displayName || '', email:storedConfig.email || ''
};
let session = parse(SESSION_KEY, null);
let remoteRole = S?.getItem(ROLE_KEY) || '';
let status = {state:'setup', text:'Firebase مربوط جاهز. سجّل الدخول واعمل المحل أو اكتب رقم المحل عشان المزامنة تشتغل.', lastSyncAt:null, pending:0};
let syncing = false;
let debounceTimer = null;
let pushStatusText = '';
let messagingContextPromise = null;
let foregroundPushBound = false;

function saveConfig() { S?.setItem(CONFIG_KEY, JSON.stringify(config)); }
function saveSession() {
  if (session) S?.setItem(SESSION_KEY, JSON.stringify(session));
  else S?.removeItem(SESSION_KEY);
}
function firebaseConfigured() { return config.projectId === DEFAULT_FIREBASE_CONFIG.projectId && config.apiKey === DEFAULT_FIREBASE_CONFIG.apiKey; }
function configured() { return firebaseConfigured() && /^[A-Za-z0-9-]{4,100}$/.test(config.shopId || ''); }
function pendingCount() {
  const data = window.CashVault?.data?.();
  if (!data) return 0;
  return data.sessions.reduce((n, s) => n + (s.syncState === 'pending' ? 1 : 0) + s.withdrawals.filter(w => w.syncState === 'pending').length, 0);
}
function setStatus(state, text) {
  status = {...status, state, text, pending: pendingCount()};
  renderStatus();
  window.CashVault?.render?.();
}
function statusText() {
  const p = pendingCount();
  if (!session) return 'Firebase مربوط جاهز. سجّل الدخول من هنا، وبيانات الخزنة شغالة محلياً وأوفلاين لحد ما تربط المحل.';
  if (!configured()) return 'Firebase مربوط جاهز. المدير يعمل محل جديد، والكاشير يكتب رقم المحل اللي المدير يبعته له.';
  if (!navigator.onLine) return `أوفلاين — الشغل محفوظ على الجهاز${p ? `، وفيه ${p} حركة مستنية المزامنة` : ''}.`;
  return status.text + (p ? ` (${p} مستنية)` : '');
}

/* ---------- Firestore REST value codec ---------- */
function encodeValue(v) {
  if (v === null || v === undefined) return {nullValue:null};
  if (typeof v === 'boolean') return {booleanValue:v};
  if (typeof v === 'number') return Number.isInteger(v) ? {integerValue:String(v)} : {doubleValue:v};
  return {stringValue:String(v)};
}
function decodeValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return !!v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeValue);
  return null;
}
function encodeFields(obj) { const f = {}; Object.entries(obj).forEach(([k,v]) => { if (v !== undefined) f[k] = encodeValue(v); }); return f; }
function decodeFields(fields) { const o = {}; Object.entries(fields || {}).forEach(([k,v]) => o[k] = decodeValue(v)); return o; }
function docId(name) { return String(name || '').split('/').pop(); }

async function authRequest(path, body) {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/${path}?key=${encodeURIComponent(config.apiKey)}`, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(authError(data?.error?.message));
  return data;
}
function authError(code) {
  const map = {
    EMAIL_EXISTS:'الإيميل ده عنده حساب. دوس دخول بدل إنشاء حساب.',
    EMAIL_NOT_FOUND:'الإيميل ده مش متسجل. دوس إنشاء حساب الأول.',
    INVALID_PASSWORD:'كلمة السر غلط.',
    INVALID_LOGIN_CREDENTIALS:'الإيميل أو كلمة السر غلط.',
    WEAK_PASSWORD:'كلمة السر قصيرة، خليها 6 حروف أو أرقام على الأقل.',
    OPERATION_NOT_ALLOWED:'فعّل تسجيل الدخول بالإيميل وكلمة السر في Firebase Authentication.',
    TOO_MANY_ATTEMPTS_TRY_LATER:'محاولات كتير. استنى شوية وحاول تاني.'
  };
  return map[String(code || '').split(' ')[0]] || 'حصلت مشكلة في تسجيل الدخول. راجع بيانات Firebase وحاول تاني.';
}
async function signInOrUp(create) {
  readForm();
  const email = String(config.email || '').trim();
  const password = $('cloud-password')?.value || '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('اكتب إيميل صحيح.');
  if (password.length < 6) throw new Error('كلمة السر لازم تكون 6 على الأقل، وبتتكتب هنا في التطبيق بس.');
  const data = await authRequest(create ? 'accounts:signUp' : 'accounts:signInWithPassword', {email, password, returnSecureToken:true});
  session = {uid:data.localId, email:data.email || email, idToken:data.idToken, refreshToken:data.refreshToken, expiresAt:Date.now() + Number(data.expiresIn || 3600) * 1000};
  saveConfig(); saveSession();
  if ($('cloud-password')) $('cloud-password').value = '';
  setStatus('signed-in', 'اتسجل الدخول. كمّل ربط المحل وبعدها دوس مزامنة الآن.');
  renderStatus();
  savePushTokenToCloud().catch(() => {});
}
async function ensureToken() {
  if (!session?.refreshToken) throw new Error('سجّل الدخول الأول.');
  if (session.idToken && session.expiresAt > Date.now() + 60000) return session.idToken;
  const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.apiKey)}`, {
    method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'refresh_token', refresh_token:session.refreshToken})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { session = null; saveSession(); throw new Error('انتهت جلسة الدخول. سجّل الدخول تاني، وبياناتك المحلية زي ما هي.'); }
  session = {...session, uid:data.user_id || session.uid, idToken:data.id_token, refreshToken:data.refresh_token || session.refreshToken, expiresAt:Date.now() + Number(data.expires_in || 3600) * 1000};
  saveSession();
  return session.idToken;
}
async function fsRequest(path, options = {}) {
  const token = await ensureToken();
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/databases/(default)/documents`;
  const res = await fetch(base + path, {
    ...options,
    headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`, ...(options.headers || {})}
  });
  if (res.status === 404 && options.allow404) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || '';
    if (res.status === 403) throw new Error('Firebase رفض الصلاحية. اتأكد إن قواعد الأمان منشورة وإن المدير ضاف حسابك للمحل.');
    if (res.status === 400) throw new Error('Firebase رفض البيانات. راجع قواعد الأمان وحاول تاني.');
    throw new Error(msg || 'المزامنة ما كملتش. الشغل محفوظ محلياً وهيتحاول تاني.');
  }
  return data;
}
const encPath = p => p.split('/').map(encodeURIComponent).join('/');
async function getDoc(path) {
  const d = await fsRequest('/' + encPath(path), {allow404:true});
  return d ? {id:docId(d.name), ...decodeFields(d.fields)} : null;
}
async function listDocs(path) {
  const out = []; let pageToken = '';
  do {
    const q = new URLSearchParams({pageSize:'1000'}); if (pageToken) q.set('pageToken', pageToken);
    const d = await fsRequest('/' + encPath(path) + '?' + q.toString(), {allow404:true});
    (d?.documents || []).forEach(doc => out.push({id:docId(doc.name), ...decodeFields(doc.fields)}));
    pageToken = d?.nextPageToken || '';
  } while (pageToken);
  return out;
}
async function patchDoc(path, obj, deleteFields = []) {
  const fields = encodeFields(obj);
  const mask = [...Object.keys(fields), ...deleteFields];
  const q = mask.map(f => 'updateMask.fieldPaths=' + encodeURIComponent(f)).join('&');
  return fsRequest('/' + encPath(path) + '?' + q, {method:'PATCH', body:JSON.stringify({fields})});
}

async function createShop() {
  readForm();
  if (!session) throw new Error('سجّل الدخول الأول بحساب المدير.');
  if (!config.shopId) config.shopId = uid();
  const shopPath = `shops/${config.shopId}`;
  const existing = await getDoc(shopPath);
  if (existing && existing.ownerUid !== session.uid) throw new Error('رقم المحل ده مربوط بمدير تاني.');
  await patchDoc(shopPath, {name:config.shopName || 'محلي', ownerUid:session.uid, showRemainingToAll:!!window.CashVault?.data?.().settings?.showRemainingToAll, createdAt:existing?.createdAt || nowIso(), updatedAt:nowIso()});
  await patchDoc(`${shopPath}/members/${session.uid}`, {role:'manager', displayName:config.displayName || 'المدير', email:session.email, active:true, createdAt:nowIso(), updatedAt:nowIso()});
  remoteRole = 'manager'; S?.setItem(ROLE_KEY, remoteRole);
  saveConfig(); renderStatus();
  await syncNow('shop-created');
}
async function addCashier() {
  readForm();
  if (remoteRole !== 'manager') throw new Error('إضافة كاشير للمدير بس، وبعد ما يعمل المحل ويزامن مرة.');
  const cashierUid = String($('cloud-cashier-uid')?.value || '').trim();
  const name = String($('cloud-cashier-name')?.value || '').trim().slice(0, 80);
  if (!/^[A-Za-z0-9_-]{10,128}$/.test(cashierUid)) throw new Error('اكتب رقم حساب الكاشير UID زي ما ظهر عنده بعد تسجيل الدخول.');
  await patchDoc(`shops/${config.shopId}/members/${cashierUid}`, {role:'cashier', displayName:name || 'كاشير', active:true, createdAt:nowIso(), updatedAt:nowIso()});
  if ($('cloud-cashier-uid')) $('cloud-cashier-uid').value = '';
  if ($('cloud-cashier-name')) $('cloud-cashier-name').value = '';
  toast('اتضاف الكاشير. يقدر دلوقتي يدخل نفس بيانات المحل ويدوس مزامنة.');
}

function remoteToLocalSession(publicDoc, withdrawals, privateDoc, shop) {
  let review = null;
  try { review = privateDoc?.reviewJson ? JSON.parse(privateDoc.reviewJson) : null; } catch { review = null; }
  const openingKnown = privateDoc != null || publicDoc.openingAmount != null;
  return {
    id:publicDoc.id, profileId:publicDoc.profileId || 'default', profileName:publicDoc.profileName || '',
    currency:publicDoc.currency || 'egp', date:publicDoc.date, openingAmount:Number(privateDoc?.openingAmount ?? publicDoc.openingAmount ?? 0),
    openingKnown, status:publicDoc.status === 'reviewed' ? 'reviewed' : 'open', review,
    createdAt:publicDoc.createdAt, updatedAt:publicDoc.updatedAt, revision:Number(publicDoc.revision || 1),
    deviceId:publicDoc.deviceId || '', createdBy:publicDoc.createdBy || '', updatedBy:publicDoc.updatedBy || '',
    syncState:'synced',
    withdrawals:withdrawals.map(w => {
      let counts = {}; try { counts = JSON.parse(w.countsJson || '{}'); } catch {}
      return {id:w.id, person:w.person, reason:w.reason || '', mode:w.mode, directAmount:Number(w.directAmount || 0), counts,
        amount:Number(w.amount || 0), status:w.status, createdAt:w.createdAt, updatedAt:w.updatedAt,
        revision:Number(w.revision || 1), deviceId:w.deviceId || '', createdBy:w.createdBy || '', updatedBy:w.updatedBy || '',
        deletedAt:w.deletedAt || null, syncState:'synced'};
    })
  };
}

async function pull() {
  const shop = await getDoc(`shops/${config.shopId}`);
  if (!shop) throw new Error('المحل ده مش موجود لسه. المدير يعمل «إنشاء محل جديد» الأول.');
  const member = await getDoc(`shops/${config.shopId}/members/${session.uid}`);
  if (!member || member.active === false) throw new Error('حسابك لسه مش مضاف للمحل. ابعت رقم UID اللي ظاهر هنا للمدير يضيفك كاشير.');
  remoteRole = member.role === 'manager' ? 'manager' : 'cashier';
  S?.setItem(ROLE_KEY, remoteRole);
  if (shop.name) config.shopName = shop.name;
  saveConfig();
  const sessionDocs = await listDocs(`shops/${config.shopId}/vaultSessions`);
  const remoteSessions = [];
  for (const sd of sessionDocs) {
    const withdrawals = await listDocs(`shops/${config.shopId}/vaultSessions/${sd.id}/withdrawals`);
    const privateDoc = remoteRole === 'manager' ? await getDoc(`shops/${config.shopId}/vaultSessions/${sd.id}/private/manager`) : null;
    remoteSessions.push(remoteToLocalSession(sd, withdrawals, privateDoc, shop));
  }
  window.CashVault?.mergeRemote?.(remoteSessions, {showRemainingToAll:!!shop.showRemainingToAll, role:remoteRole});
  return shop;
}

async function push() {
  const data = window.CashVault?.data?.();
  if (!data) return;
  const isManager = remoteRole === 'manager';
  if (isManager) {
    await patchDoc(`shops/${config.shopId}`, {showRemainingToAll:!!data.settings.showRemainingToAll, updatedAt:nowIso()});
  }
  for (const s of data.sessions) {
    const base = `shops/${config.shopId}/vaultSessions/${s.id}`;
    const sessionPending = s.syncState === 'pending';
    const pendingWithdrawals = s.withdrawals.filter(w => w.syncState === 'pending' && (isManager || w.createdBy === session.uid || !w.createdBy));
    if (!sessionPending && !pendingWithdrawals.length) continue;
    if (isManager || !s.createdBy || s.createdBy === session.uid) {
      const pub = {profileId:s.profileId, profileName:s.profileName || '', currency:s.currency, date:s.date,
        status:isManager ? s.status : 'open', createdAt:s.createdAt, updatedAt:s.updatedAt, revision:s.revision,
        deviceId:s.deviceId || '', createdBy:s.createdBy || session.uid, updatedBy:session.uid};
      const deletes = [];
      if (isManager && data.settings.showRemainingToAll) pub.openingAmount = s.openingAmount;
      else if (isManager) deletes.push('openingAmount');
      await patchDoc(base, pub, deletes);
    }
    if (isManager && sessionPending) {
      await patchDoc(`${base}/private/manager`, {openingAmount:s.openingAmount, reviewJson:s.review ? JSON.stringify(s.review) : '', revision:s.revision, updatedAt:s.updatedAt, updatedBy:session.uid});
    }
    for (const w of pendingWithdrawals) {
      await patchDoc(`${base}/withdrawals/${w.id}`, {
        person:w.person, reason:w.reason || '', mode:w.mode, directAmount:w.directAmount,
        countsJson:JSON.stringify(w.counts || {}), amount:w.amount,
        status:isManager ? w.status : 'pending', createdAt:w.createdAt, updatedAt:w.updatedAt,
        revision:w.revision, deviceId:w.deviceId || '', createdBy:w.createdBy || session.uid,
        updatedBy:session.uid, deletedAt:w.deletedAt || null
      });
    }
    window.CashVault?.markSynced?.(s.id, s.revision, pendingWithdrawals.map(w => [w.id, w.revision]));
  }
}

async function syncNow(reason = 'manual') {
  if (syncing) return;
  readForm(false);
  if (!configured()) { setStatus('setup', 'Firebase مربوط جاهز. المدير يعمل محل جديد، والكاشير يكتب رقم المحل من الإعدادات.'); return; }
  if (!session) { setStatus('setup', 'سجّل الدخول من إعدادات المزامنة الأول.'); return; }
  if (!navigator.onLine) { setStatus('offline', statusText()); return; }
  syncing = true; setStatus('syncing', 'بنزامن سحب الخزنة…');
  try {
    await pull();
    await push();
    await pull();
    await savePushTokenToCloud().catch(() => {});
    status.lastSyncAt = nowIso();
    setStatus('ok', `المزامنة شغالة ✅ آخر مزامنة ${new Date(status.lastSyncAt).toLocaleTimeString('ar-EG')}`);
  } catch (e) {
    setStatus('error', e.message || 'المزامنة ما كملتش. الشغل محفوظ محلياً وهيتحاول تاني.');
    if (reason === 'manual' || reason === 'shop-created') toast(status.text, 'warning');
  } finally { syncing = false; renderStatus(); }
}
function scheduleSync() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => syncNow('change'), 1500);
}
function toast(text, icon = 'success') {
  window.Swal?.fire({icon, title:text, toast:true, position:'top-end', showConfirmButton:false, timer:3200});
}
async function run(action) {
  try { await action(); }
  catch (e) { setStatus('error', e.message || 'حصلت مشكلة.'); toast(status.text, 'warning'); }
}


/* ---------- Web Push notifications (Firebase Cloud Messaging) ---------- */
function pushDeviceId() {
  let id = S?.getItem(PUSH_DEVICE_KEY) || '';
  if (!/^[A-Za-z0-9-]{8,100}$/.test(id)) { id = uid(); S?.setItem(PUSH_DEVICE_KEY, id); }
  return id;
}
function pushSupported() {
  return typeof window !== 'undefined' && window.isSecureContext
    && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
}
function renderPush() {
  const box = $('cloud-push-enabled');
  const el = $('cloud-push-status');
  const enabled = S?.getItem(PUSH_ENABLED_KEY) === 'true' && !!S?.getItem(PUSH_TOKEN_KEY);
  if (box) box.checked = enabled;
  if (!el) return;
  if (!pushSupported()) el.textContent = 'الإشعارات مش مدعومة على المتصفح ده. جرّب Chrome على الموبايل بعد تثبيت التطبيق.';
  else if (Notification.permission === 'denied') el.textContent = 'إذن الإشعارات مقفول من المتصفح. افتح إعدادات الموقع واسمح بالإشعارات، وبعدها فعّل المربع ده.';
  else el.textContent = pushStatusText || (enabled
    ? 'الإشعارات مفعّلة على الجهاز ده، والتوكن محفوظ.'
    : 'علّم على المربع عشان نطلب إذن الإشعارات ونحفظ توكن الجهاز ده.');
}
async function messagingContext() {
  if (!pushSupported()) throw new Error('الإشعارات مش مدعومة على المتصفح ده.');
  if (!messagingContextPromise) {
    messagingContextPromise = (async () => {
      // مكتبات Firebase بتتحمل من الإنترنت وقت تفعيل الإشعارات بس،
      // فالتطبيق الأساسي يفضل خفيف وشغال أوفلاين من الكاش.
      const [{initializeApp, getApps, getApp}, messagingModule] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js')
      ]);
      if (!(await messagingModule.isSupported())) throw new Error('الإشعارات مش مدعومة على المتصفح ده.');
      const app = getApps().length ? getApp() : initializeApp(DEFAULT_FIREBASE_CONFIG);
      const messaging = messagingModule.getMessaging(app);
      const registration = await navigator.serviceWorker.register('./firebase-messaging-sw.js', {
        scope:'./firebase-cloud-messaging-push-scope', updateViaCache:'none'
      });
      await navigator.serviceWorker.ready;
      if (!foregroundPushBound) {
        foregroundPushBound = true;
        messagingModule.onMessage(messaging, payload => {
          const title = String(payload?.notification?.title || payload?.data?.title || 'حاسبة النقدية').slice(0, 120);
          const body = String(payload?.notification?.body || payload?.data?.body || 'فيه تحديث جديد في الخزنة.').slice(0, 500);
          registration.showNotification(title, {
            body, icon:new URL('./icons/icon-192.png', window.location.href).href, badge:new URL('./icons/icon-72.png', window.location.href).href,
            data:{url:payload?.data?.url || './index.html'}
          }).catch(() => toast(`${title}: ${body}`));
        });
      }
      return {messaging, messagingModule, registration};
    })().catch(error => { messagingContextPromise = null; throw error; });
  }
  return messagingContextPromise;
}
async function savePushTokenToCloud() {
  const token = S?.getItem(PUSH_TOKEN_KEY) || '';
  const enabled = S?.getItem(PUSH_ENABLED_KEY) === 'true';
  if (!token || !session || !configured()) return false;
  const signature = [config.shopId, session.uid, pushDeviceId(), enabled ? token : 'disabled'].join('|');
  if (S?.getItem(PUSH_CLOUD_SIGNATURE_KEY) === signature) return true;
  await patchDoc(`shops/${config.shopId}/members/${session.uid}/devices/${pushDeviceId()}`, {
    token:enabled ? token : '', enabled, platform:String(navigator.userAgent || '').slice(0, 240),
    updatedAt:nowIso()
  });
  S?.setItem(PUSH_CLOUD_SIGNATURE_KEY, signature);
  return true;
}
async function enablePush(options = {}) {
  if (!pushSupported()) throw new Error('الإشعارات مش مدعومة على المتصفح ده. جرّب Chrome على الموبايل.');
  if (!navigator.onLine) throw new Error('فعّل الإشعارات وانت متصل بالنت مرة واحدة، وبعدها التوكن يفضل محفوظ.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('إذن الإشعارات ما اتوافقش عليه. اسمح بالإشعارات من إعدادات المتصفح وحاول تاني.');
  const {messaging, messagingModule, registration} = await messagingContext();
  const token = await messagingModule.getToken(messaging, {
    vapidKey:DEFAULT_VAPID_PUBLIC_KEY, serviceWorkerRegistration:registration
  });
  if (!token) throw new Error('ما قدرناش نجيب توكن الإشعارات. اتأكد من النت وحاول تاني.');
  S?.setItem(PUSH_TOKEN_KEY, token);
  S?.setItem(PUSH_ENABLED_KEY, 'true');
  S?.removeItem(PUSH_CLOUD_SIGNATURE_KEY);
  let cloudSaved = false;
  try { cloudSaved = await savePushTokenToCloud(); } catch { cloudSaved = false; }
  pushStatusText = cloudSaved
    ? 'الإشعارات مفعّلة على الجهاز ده، والتوكن محفوظ في حساب المحل.'
    : 'الإشعارات مفعّلة والتوكن محفوظ على الجهاز ده. هيتحفظ في حساب المحل بعد تسجيل الدخول وربط المحل ونشر قواعد الأمان المحدثة.';
  renderPush();
  if (!options.silent) toast('الإشعارات اتفعّلت على الجهاز ده ✅');
}
async function disablePush() {
  S?.setItem(PUSH_ENABLED_KEY, 'false');
  try {
    const {messaging, messagingModule} = await messagingContext();
    await messagingModule.deleteToken(messaging);
  } catch { /* التوكن المحلي هيتمسح حتى لو النت أو المكتبة مش متاحة */ }
  try {
    const registration = await navigator.serviceWorker.getRegistration('./firebase-cloud-messaging-push-scope');
    const subscription = await registration?.pushManager?.getSubscription();
    await subscription?.unsubscribe();
  } catch { /* إيقاف التوكن المحلي والسحابي يكمل */ }
  try { await savePushTokenToCloud(); } catch { /* الإيقاف المحلي هو الأساس */ }
  S?.removeItem(PUSH_TOKEN_KEY);
  S?.removeItem(PUSH_CLOUD_SIGNATURE_KEY);
  pushStatusText = 'الإشعارات مقفولة على الجهاز ده. إذن المتصفح نفسه يقدر يتقفل من إعدادات الموقع.';
  renderPush();
  toast('الإشعارات اتقفلت على الجهاز ده.');
}
async function refreshPushToken() {
  if (S?.getItem(PUSH_ENABLED_KEY) !== 'true' || !pushSupported()
      || Notification.permission !== 'granted' || !navigator.onLine) { renderPush(); return; }
  try { await enablePush({silent:true}); }
  catch { pushStatusText = 'الإشعارات مفعّلة والتوكن القديم محفوظ، لكن تحديثه ما كملش دلوقتي.'; renderPush(); }
}

function readForm(save = true) {
  const get = id => $(id)?.value?.trim();
  Object.assign(config, DEFAULT_FIREBASE_CONFIG);
  if ($('cloud-shop-id')) config.shopId = get('cloud-shop-id');
  if ($('cloud-shop-name')) config.shopName = get('cloud-shop-name').slice(0, 80);
  if ($('cloud-display-name')) config.displayName = get('cloud-display-name').slice(0, 80);
  if ($('cloud-email')) config.email = get('cloud-email').toLowerCase();
  if (save) saveConfig();
  renderStatus();
}
function renderStatus() {
  const el = $('cloud-sync-status'); if (!el) return;
  const p = pendingCount();
  el.className = 'adv-status ' + (status.state === 'ok' ? 'ok' : 'warn');
  el.textContent = statusText();
  const account = $('cloud-account-status');
  if (account) account.innerHTML = session
    ? `مسجل دخول: <b>${esc(session.email || '')}</b>${remoteRole ? ` — ${remoteRole === 'manager' ? '👑 مدير' : '👤 كاشير'}` : ''}<br>رقم حسابك UID:<br><code id="cloud-uid">${esc(session.uid)}</code>`
    : 'لسه ما سجلتش دخول للمزامنة.';
  const pending = $('cloud-pending-status');
  if (pending) pending.textContent = p ? `فيه ${p} حركة محلية مستنية المزامنة، ومحفوظة على الجهاز.` : 'ما فيش حركات مستنية المزامنة.';
  const managerBox = $('cloud-manager-box');
  if (managerBox) managerBox.hidden = remoteRole !== 'manager';
  renderPush();
}

function inject() {
  saveConfig();
  const data = $('tab-data');
  if (!data || $('cloud-sync-card')) { renderStatus(); return; }
  data.insertAdjacentHTML('beforeend', `
  <details id="cloud-sync-card" class="neu-card settings-accordion" open>
    <summary class="neu-card-title"><span class="title-wrap"><i class="fas fa-cloud"></i><span>المزامنة السحابية لسحب الخزنة</span><span class="vault-new">NEW</span></span><i class="fas fa-chevron-down accordion-arrow"></i></summary>
    <div class="accordion-content cloud-sync">
      <p>Firebase Spark مربوط جاهز ومجاني وبلا بطاقة، ومش هتكتب أي أكواد ربط. الشغل يفضل شغال أوفلاين، وأول ما النت يرجع السحبات تتزامن بين الموبايلات. المدير بس يشوف مبلغ البداية والمتبقي ويراجع، والكاشير يسجل سحبه بس.</p>
      <div id="cloud-sync-status" class="adv-status warn"></div>
      <label>اسم المحل<input id="cloud-shop-name" class="adv-field" maxlength="80" placeholder="اسم المحل"></label>
      <label>اسمك في المحل<input id="cloud-display-name" class="adv-field" maxlength="80" placeholder="المدير / اسم الكاشير"></label>
      <label>رقم المحل Shop ID<input id="cloud-shop-id" class="adv-field" dir="ltr" autocomplete="off" placeholder="المدير يعمله، والكاشير يكتبه زي ما هو"></label>
      <label>الإيميل<input id="cloud-email" class="adv-field" dir="ltr" type="email" autocomplete="username" placeholder="name@example.com"></label>
      <label>كلمة السر<input id="cloud-password" class="adv-field" dir="ltr" type="password" autocomplete="current-password" placeholder="بتتكتب هنا بس ومش بتتحفظ"></label>
      <div class="adv-grid">
        <button class="adv-btn primary" id="cloud-sign-in" type="button">دخول</button>
        <button class="adv-btn" id="cloud-sign-up" type="button">إنشاء حساب</button>
        <button class="adv-btn" id="cloud-create-shop" type="button">إنشاء محل جديد 👑</button>
        <button class="adv-btn primary" id="cloud-sync-now" type="button">مزامنة الآن</button>
      </div>
      <p id="cloud-account-status"></p>
      <p id="cloud-pending-status"></p>
      <div class="adv-grid">
        <button class="adv-btn" id="cloud-copy-shop" type="button">نسخ رقم المحل</button>
        <button class="adv-btn" id="cloud-copy-uid" type="button">نسخ رقم حسابي UID</button>
        <button class="adv-btn" id="cloud-save-config" type="button">حفظ بيانات المحل</button>
        <button class="adv-btn" id="cloud-sign-out" type="button">خروج من المزامنة</button>
      </div>
      <div id="cloud-push-box">
        <h3>🔔 إشعارات الجهاز</h3>
        <label class="cloud-push-toggle"><input id="cloud-push-enabled" type="checkbox"> تفعيل إشعارات Web Push على الجهاز ده</label>
        <p id="cloud-push-status"></p>
        <p>تفعيل الإشعارات بيحفظ توكن الجهاز بس. الإرسال التلقائي عند كل سحب لسه مش شغال، لأنه محتاج خدمة إرسال من سيرفر، وCloud Functions في Firebase محتاجة خطة Blaze. مش هنفعّل أي خطة مدفوعة.</p>
      </div>
      <div id="cloud-manager-box" hidden>
        <h3>👑 إضافة كاشير</h3>
        <p>الكاشير يعمل حساب من موبايله ويبعت لك رقم UID اللي ظهر عنده، وانت تضيفه هنا. ما تبعتش كلمة سرك لحد.</p>
        <label>اسم الكاشير<input id="cloud-cashier-name" class="adv-field" maxlength="80"></label>
        <label>رقم حساب الكاشير UID<input id="cloud-cashier-uid" class="adv-field" dir="ltr" autocomplete="off"></label>
        <button class="adv-btn primary" id="cloud-add-cashier" type="button" style="width:100%">إضافة الكاشير للمحل</button>
      </div>
      <p>كلمة السر وتوكن الإشعارات مش بيدخلوا النسخة الاحتياطية. لو قفلت المزامنة أو النت قطع، بيانات الخزنة المحلية ما تتمسحش.</p>
    </div>
  </details>`);
  $('cloud-shop-name').value = config.shopName || '';
  $('cloud-display-name').value = config.displayName || '';
  $('cloud-shop-id').value = config.shopId || '';
  $('cloud-email').value = config.email || session?.email || '';
  ['cloud-shop-name','cloud-display-name','cloud-shop-id','cloud-email'].forEach(id => $(id)?.addEventListener('change', () => readForm()));
  $('cloud-sign-in')?.addEventListener('click', () => run(() => signInOrUp(false)));
  $('cloud-sign-up')?.addEventListener('click', () => run(() => signInOrUp(true)));
  $('cloud-create-shop')?.addEventListener('click', () => run(createShop));
  $('cloud-sync-now')?.addEventListener('click', () => syncNow('manual'));
  $('cloud-add-cashier')?.addEventListener('click', () => run(addCashier));
  $('cloud-save-config')?.addEventListener('click', () => { readForm(); toast('اتحفظت بيانات المحل على الجهاز ده بس.'); });
  $('cloud-copy-shop')?.addEventListener('click', async () => { readForm(); await navigator.clipboard?.writeText(config.shopId || ''); toast(config.shopId ? 'اتنسخ رقم المحل.' : 'لسه ما فيش رقم محل.', config.shopId ? 'success' : 'warning'); });
  $('cloud-copy-uid')?.addEventListener('click', async () => { await navigator.clipboard?.writeText(session?.uid || ''); toast(session?.uid ? 'اتنسخ رقم حسابك UID.' : 'سجّل الدخول الأول.', session?.uid ? 'success' : 'warning'); });
  $('cloud-sign-out')?.addEventListener('click', async () => {
    if (S?.getItem(PUSH_ENABLED_KEY) === 'true') {
      S?.setItem(PUSH_ENABLED_KEY, 'false');
      try { await savePushTokenToCloud(); } catch { /* الخروج المحلي يكمل */ }
      S?.setItem(PUSH_ENABLED_KEY, 'true');
      S?.removeItem(PUSH_CLOUD_SIGNATURE_KEY);
    }
    session = null; remoteRole = ''; saveSession(); S?.removeItem(ROLE_KEY);
    setStatus('setup', 'خرجت من المزامنة. بيانات الخزنة المحلية زي ما هي ومش هتتمسح.');
    renderPush();
  });
  $('cloud-push-enabled')?.addEventListener('change', event => {
    const action = event.target.checked ? enablePush : disablePush;
    run(action).finally(renderPush);
  });
  renderStatus();
  refreshPushToken().catch(() => {});
  if (configured() && session && navigator.onLine) setTimeout(() => syncNow('start'), 1200);
}

if (typeof window !== 'undefined') {
  window.CashSync = {syncNow, statusText, role:() => remoteRole, uid:() => session?.uid || '', configured, firebaseConfigured, pendingCount, enablePush, disablePush};
  document.addEventListener('DOMContentLoaded', () => setTimeout(inject, 0));
  if (document.readyState !== 'loading') setTimeout(inject, 0);
  document.addEventListener('cash-vault-changed', e => { renderStatus(); if (e.detail?.reason !== 'vault-remote-merge') scheduleSync(); });
  window.addEventListener('online', () => syncNow('online'));
  window.addEventListener('offline', () => setStatus('offline', statusText()));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow('visible'); });
  setInterval(() => { if (!document.hidden) syncNow('poll'); }, 60000);
}
if (typeof module !== 'undefined') module.exports = {encodeFields, decodeFields, encodeValue, decodeValue, DEFAULT_FIREBASE_CONFIG, DEFAULT_VAPID_PUBLIC_KEY};
})();
