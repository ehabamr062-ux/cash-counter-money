(() => {
'use strict';
/*
 * مزامنة سحب الخزنة بين الموبايلات — Firebase Spark (مجاني، بلا بطاقة).
 * أوفلاين أولاً: البيانات المحلية لا تُحذف ولا تُستبدل بالكامل أبداً.
 * المزامنة تدمج كل يوم وكل سحبة لوحدها بالمراجعة revision، والحذف
 * ينتقل كعلامة deletedAt حتى لا ترجع سحبة محذوفة من جهاز آخر.
 * مبلغ البداية ومراجعة المدير في مستند private لا يقرأه الكاشير.
 * الدخول بكود المحل بس: حساب Firebase مجهول مربوط بالجهاز، من غير
 * إيميل أو كلمة سر. الكود نفسه مش بيتحفظ في Firestore؛ بيتحفظ SHA-256
 * بتاعه بس في shopInvites، والمدير يقدر يغيّره أو يلغيه.
 */
const S = typeof window !== 'undefined' ? window.AppStorage : null;
const $ = id => document.getElementById(id);
const CONFIG_KEY = 'cashCloudSyncConfigV1';
const SESSION_KEY = 'cashCloudSyncSessionV1';
const ROLE_KEY = 'cashCloudSyncRoleV1';
const LAST_SYNC_KEY = 'cashCloudSyncLastAtV1';
const SETTINGS_DIRTY_KEY = 'cashCloudSyncSettingsDirtyV1';
const LOGIN_CHOICE_KEY = 'cashSerialLoginChoiceV1';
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

/* ---------- Shop codes: code only, no email/password ---------- */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // من غير I/L/O/0/1 عشان ما تتلخبطش
function normalizeCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    .replace(/^CASHSHOP/, '');
}
function formatCode(value) {
  const code = normalizeCode(value);
  if (!/^[KM][A-HJ-KM-NP-Z2-9]{16}$/.test(code)) return code;
  return `${code[0]}-${code.slice(1, 5)}-${code.slice(5, 9)}-${code.slice(9, 13)}-${code.slice(13)}`;
}
function isShopCode(value) { return /^[KM][A-HJ-KM-NP-Z2-9]{16}$/.test(normalizeCode(value)); }
function randomCode(role) {
  const prefix = role === 'manager' ? 'M' : 'K';
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  // 248 = أكبر مضاعف لطول الأبجدية (31) تحت 256، عشان الاختيار يبقى متوازن.
  let out = prefix;
  let i = 0;
  while (out.length < 17) {
    if (i >= bytes.length) { crypto.getRandomValues(bytes); i = 0; }
    const byte = bytes[i++];
    if (byte < 248) out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return formatCode(out);
}
async function codeHash(value) {
  const code = normalizeCode(value);
  if (!isShopCode(code)) throw new Error('الكود مش مظبوط. انسخه زي ما هو أو امسح QR تاني.');
  if (!crypto.subtle) throw new Error('المتصفح ده مش بيدعم حماية الكود. افتح التطبيق من رابطه الآمن وحاول تاني.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`cash-counter-money:${code}`));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function derivedShopName() {
  return String(S?.getItem('storeName') || window.CashFeatures?.activeProfile?.()?.name || config.shopName || 'محلي').trim().slice(0, 80) || 'محلي';
}
function derivedDisplayName(role) {
  const selected = $('cloud-display-name')?.value?.trim();
  return String(selected || config.displayName || S?.getItem('userName') || (role === 'manager' ? 'المدير' : 'كاشير')).trim().slice(0, 80)
    || (role === 'manager' ? 'المدير' : 'كاشير');
}
function extractCodeFromQr(text) {
  const raw = String(text || '').trim().toUpperCase();
  const match = raw.match(/(?:CASHSHOP[:/])?\b([KM](?:-?[A-HJ-KM-NP-Z2-9]{4}){4})\b/);
  return match ? formatCode(match[1]) : '';
}

const storedConfig = parse(CONFIG_KEY, {});
let config = {
  ...DEFAULT_FIREBASE_CONFIG,
  shopId:storedConfig.shopId || '', shopName:storedConfig.shopName || '',
  displayName:storedConfig.displayName || '',
  // أكواد المدير بتتحفظ على جهازه بس عشان يعرضها/ينسخها، ومش بتدخل النسخة الاحتياطية.
  inviteCode:storedConfig.inviteCode || '', inviteHash:storedConfig.inviteHash || '',
  recoveryCode:storedConfig.recoveryCode || '', recoveryHash:storedConfig.recoveryHash || ''
};
let session = parse(SESSION_KEY, null);
let remoteRole = S?.getItem(ROLE_KEY) || '';
let status = {state:'setup', text:'المزامنة بالكود بس. المدير يعمل محل ويطلع كود، والكاشير يدخل الكود أو يمسح QR.', lastSyncAt:S?.getItem(LAST_SYNC_KEY) || null, pending:0};
let syncing = false;
let queuedSyncReason = '';
let queuedSyncAt = 0;
let syncStartedAt = 0;
let lastSyncFinishedAt = 0;
let pollTimer = null;
let debounceTimer = null;
let pushStatusText = '';
let messagingContextPromise = null;
let foregroundPushBound = false;
let membersCache = [];
let qrStream = null;
let qrScanTimer = null;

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
  if (!session) return 'الدخول بالكود بس، من غير إيميل أو كلمة سر. المدير يعمل محل ويطلع كود، والكاشير يدخل الكود أو يمسح QR.';
  if (!configured()) return 'الجهاز مربوط، ولسه محتاج كود محل. المدير يعمل محل جديد، والكاشير يدخل الكود اللي المدير يبعته له.';
  const last = status.lastSyncAt ? ` آخر مزامنة ${new Date(status.lastSyncAt).toLocaleTimeString('ar-EG')}.` : '';
  if (!navigator.onLine) return `أوفلاين — الشغل محفوظ على الجهاز${p ? `، وفيه ${p} حركة مستنية المزامنة` : ''}.${last}`;
  if (status.state === 'ok') return status.text + (p ? ` (${p} مستنية)` : '');
  return status.text + last + (p ? ` (${p} مستنية)` : '');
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
    OPERATION_NOT_ALLOWED:'دخول الجهاز المجهول لسه مش مفعّل في Firebase Authentication. فعّل Anonymous مرة واحدة، وبيانات الخزنة المحلية زي ما هي.',
    TOO_MANY_ATTEMPTS_TRY_LATER:'محاولات كتير. استنى شوية وحاول تاني.'
  };
  return map[String(code || '').split(' ')[0]] || 'حصلت مشكلة في ربط الجهاز بالمزامنة. اتأكد من النت وحاول تاني.';
}
async function ensureAnonymousSession() {
  if (session?.uid && session?.refreshToken) return session;
  // حساب مجهول مربوط بالجهاز ده بس؛ مفيش إيميل ولا كلمة سر من المستخدم.
  const data = await authRequest('accounts:signUp', {returnSecureToken:true});
  session = {uid:data.localId, anonymous:true, idToken:data.idToken, refreshToken:data.refreshToken,
    expiresAt:Date.now() + Number(data.expiresIn || 3600) * 1000};
  saveSession();
  return session;
}
async function ensureToken() {
  if (!session?.refreshToken) throw new Error('ادخل بكود المحل الأول.');
  if (session.idToken && session.expiresAt > Date.now() + 60000) return session.idToken;
  const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.apiKey)}`, {
    method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'refresh_token', refresh_token:session.refreshToken})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { session = null; saveSession(); throw new Error('ربط الجهاز انتهى. ادخل بكود المحل تاني، وبياناتك المحلية زي ما هي.'); }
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
    if (res.status === 403) throw new Error('Firebase رفض الصلاحية. اتأكد إن قواعد الأمان الجديدة منشورة، وإن الكود لسه شغال ومش ملغي، وإن المدير ما وقفش الجهاز ده.');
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

async function writeInvite(role, code) {
  const hash = await codeHash(code);
  await patchDoc(`shopInvites/${hash}`, {
    shopId:config.shopId, role, active:true, createdBy:session.uid,
    createdAt:nowIso(), updatedAt:nowIso()
  });
  return hash;
}
async function disableInvite(hash) {
  if (!hash) return;
  await patchDoc(`shopInvites/${hash}`, {active:false, updatedAt:nowIso(), disabledBy:session.uid});
}
async function ensureManagerCodes() {
  if (!config.inviteCode || !config.inviteHash) {
    config.inviteCode = randomCode('cashier');
    config.inviteHash = await writeInvite('cashier', config.inviteCode);
  }
  if (!config.recoveryCode || !config.recoveryHash) {
    config.recoveryCode = randomCode('manager');
    config.recoveryHash = await writeInvite('manager', config.recoveryCode);
  }
  saveConfig();
}
async function createShop() {
  readForm();
  await ensureAnonymousSession();
  config.shopName = derivedShopName();
  config.displayName = derivedDisplayName('manager');
  if (!config.shopId) config.shopId = uid();
  const shopPath = `shops/${config.shopId}`;
  const existing = await getDoc(shopPath).catch(() => null);
  if (existing && existing.ownerUid !== session.uid && remoteRole !== 'manager') {
    // جهاز جديد على محل قديم: ما نعملش محل فوقه، كود الاسترداد هو الطريق.
    throw new Error('المحل ده موجود على جهاز مدير تاني. ادخل بكود استرداد المدير، أو اعمل محل جديد من جهاز فاضي.');
  }
  await patchDoc(shopPath, {name:config.shopName, ownerUid:existing?.ownerUid || session.uid,
    showRemainingToAll:!!window.CashVault?.data?.().settings?.showRemainingToAll,
    createdAt:existing?.createdAt || nowIso(), updatedAt:nowIso()});
  await patchDoc(`${shopPath}/members/${session.uid}`, {role:'manager', displayName:config.displayName,
    active:true, joinedVia:'code', createdAt:nowIso(), updatedAt:nowIso()}, ['email']);
  remoteRole = 'manager'; S?.setItem(ROLE_KEY, remoteRole);
  await ensureManagerCodes();
  saveConfig(); renderStatus();
  toast('المحل جاهز. ابعت كود الكاشير أو QR للي هيشتغلوا، واحفظ كود الاسترداد بره الموبايل.');
  await syncNow('shop-created');
  await refreshMembers().catch(() => {});
  showLoginSuccess('manager', true);
}
async function joinWithCode(codeValue) {
  readForm();
  const code = formatCode(codeValue || $('cloud-shop-code')?.value || '');
  if (!isShopCode(code)) throw new Error('اكتب كود المحل زي ما هو، أو امسح QR.');
  await ensureAnonymousSession();
  const hash = await codeHash(code);
  const invite = await getDoc(`shopInvites/${hash}`);
  if (!invite || invite.active === false || !invite.shopId) {
    throw new Error('الكود ده مش شغال أو اتلغى. اطلب كود جديد من المدير.');
  }
  const role = invite.role === 'manager' ? 'manager' : 'cashier';
  if (config.shopId && config.shopId !== invite.shopId) {
    throw new Error('الجهاز ده مربوط بمحل تاني. افصل الجهاز من المزامنة الأول عشان بيانات المحلين ما تختلطش.');
  }
  config.shopId = invite.shopId;
  config.displayName = derivedDisplayName(role);
  const memberPath = `shops/${config.shopId}/members/${session.uid}`;
  const existingMember = await getDoc(memberPath).catch(() => null);
  if (existingMember?.active === false) throw new Error('المدير واقف الجهاز ده من المحل. كلّم المدير يفعّله تاني.');
  const finalRole = existingMember?.role === 'manager' ? 'manager' : role;
  await patchDoc(memberPath, {role:finalRole, displayName:config.displayName, active:true,
    joinedVia:'code', inviteHash:hash,
    createdAt:existingMember?.createdAt || nowIso(), updatedAt:nowIso()}, ['email']);
  // ما نسيبش بصمة الكود في مستند العضو بعد ما الدخول يتم.
  await patchDoc(memberPath, {updatedAt:nowIso()}, ['inviteHash']).catch(() => {});
  remoteRole = finalRole; S?.setItem(ROLE_KEY, remoteRole);
  if ($('cloud-shop-code')) $('cloud-shop-code').value = '';
  if (role === 'manager') {
    // كود الاسترداد بيتبدل بعد استعماله، عشان القديم ما يفضلش مفتاح مدير شغال.
    const oldHash = hash;
    config.recoveryCode = randomCode('manager');
    config.recoveryHash = await writeInvite('manager', config.recoveryCode);
    await disableInvite(oldHash).catch(() => {});
    if (!config.inviteCode) {
      config.inviteCode = randomCode('cashier');
      config.inviteHash = await writeInvite('cashier', config.inviteCode);
    }
    toast('دخلت كمدير. اتعمل كود استرداد جديد، احفظه بره الموبايل وما تبعتوش لحد.');
  } else {
    toast('دخلت المحل بالكود ✅');
  }
  saveConfig(); renderStatus();
  await syncNow('joined');
  if (remoteRole === 'manager') await refreshMembers().catch(() => {});
  showLoginSuccess(remoteRole, role === 'manager');
}
async function rotateCode(role) {
  readForm();
  if (remoteRole !== 'manager' || !configured() || !session) throw new Error('تغيير الكود للمدير بس بعد ربط المحل.');
  const oldHash = role === 'manager' ? config.recoveryHash : config.inviteHash;
  const code = randomCode(role);
  const hash = await writeInvite(role, code);
  if (role === 'manager') { config.recoveryCode = code; config.recoveryHash = hash; }
  else { config.inviteCode = code; config.inviteHash = hash; }
  saveConfig(); renderStatus();
  if (oldHash && oldHash !== hash) await disableInvite(oldHash).catch(() => {
    toast('اتعمل كود جديد، لكن إلغاء القديم ما كملش. حاول تاني وانت متصل.', 'warning');
  });
  toast(role === 'manager' ? 'اتعمل كود استرداد جديد والقديم اتلغى.' : 'اتعمل كود كاشير جديد والقديم اتلغى. اللي دخلوا قبل كده لسه موجودين لحد ما توقفهم من قائمة الأجهزة.');
}
async function revokeCashierCode() {
  if (remoteRole !== 'manager' || !config.inviteHash) throw new Error('ما فيش كود كاشير شغال على الجهاز ده عشان يتلغي.');
  await disableInvite(config.inviteHash);
  config.inviteCode = ''; config.inviteHash = '';
  saveConfig(); renderStatus();
  toast('كود الكاشير اتلغى. اللي دخلوا قبل كده لسه موجودين لحد ما توقفهم من قائمة الأجهزة.');
}
async function refreshMembers() {
  if (remoteRole !== 'manager' || !configured() || !session) { membersCache = []; renderMembers(); return; }
  membersCache = await listDocs(`shops/${config.shopId}/members`);
  renderMembers();
}
async function setMemberActive(memberUid, active) {
  if (remoteRole !== 'manager') throw new Error('إيقاف أو تفعيل الأجهزة للمدير بس.');
  if (memberUid === session.uid) throw new Error('ما ينفعش توقف جهاز المدير الحالي.');
  await patchDoc(`shops/${config.shopId}/members/${memberUid}`, {active, updatedAt:nowIso()});
  toast(active ? 'الجهاز اتفعّل تاني.' : 'الجهاز اتوقف ومش هيقدر يزامن.');
  await refreshMembers();
}
function renderMembers() {
  const box = $('cloud-members-list');
  if (!box) return;
  if (remoteRole !== 'manager') { box.innerHTML = ''; return; }
  if (!membersCache.length) { box.innerHTML = '<p>لسه ما جبناش قائمة الأجهزة. دوس تحديث القائمة وانت متصل.</p>'; return; }
  box.innerHTML = membersCache.map(member => {
    const isSelf = member.id === session?.uid;
    const roleText = member.role === 'manager' ? '👑 مدير' : '👤 كاشير';
    const state = member.active === false ? 'موقوف' : 'شغال';
    return `<div class="cloud-member-row"><div><b>${esc(member.displayName || roleText)}</b><br><small>${roleText} — ${state}${isSelf ? ' — الجهاز ده' : ''}</small></div>${
      isSelf ? '' : `<button class="adv-btn" type="button" data-member-toggle="${esc(member.id)}" data-active="${member.active === false ? 'true' : 'false'}">${member.active === false ? 'تفعيل' : 'إيقاف'}</button>`
    }</div>`;
  }).join('');
  box.querySelectorAll('[data-member-toggle]').forEach(button => {
    button.addEventListener('click', () => run(() => setMemberActive(button.dataset.memberToggle, button.dataset.active === 'true')));
  });
}

/* ---------- QR scan: camera when supported, manual code always works ---------- */
function stopQrScan() {
  if (qrScanTimer) { clearInterval(qrScanTimer); qrScanTimer = null; }
  qrStream?.getTracks?.().forEach(track => track.stop());
  qrStream = null;
  const video = $('cloud-qr-video');
  if (video) { video.srcObject = null; video.hidden = true; }
  const stop = $('cloud-stop-qr');
  if (stop) stop.hidden = true;
}
async function scanQr() {
  const statusEl = $('cloud-qr-status');
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
    if (statusEl) statusEl.textContent = 'مسح QR بالكاميرا مش مدعوم على المتصفح ده. اكتب الكود يدوي، أو اختار صورة QR لو الزر ظاهر.';
    throw new Error('مسح QR بالكاميرا مش مدعوم هنا. اكتب الكود يدوي.');
  }
  const detector = new BarcodeDetector({formats:['qr_code']});
  qrStream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}, audio:false});
  const video = $('cloud-qr-video');
  video.srcObject = qrStream;
  video.hidden = false;
  $('cloud-stop-qr').hidden = false;
  await video.play();
  if (statusEl) statusEl.textContent = 'وجّه الكاميرا على QR كود المحل…';
  qrScanTimer = setInterval(async () => {
    try {
      const codes = await detector.detect(video);
      const code = extractCodeFromQr(codes?.[0]?.rawValue || '');
      if (!code) return;
      stopQrScan();
      if ($('cloud-shop-code')) $('cloud-shop-code').value = code;
      if (statusEl) statusEl.textContent = 'اتقرأ الكود، بندخل المحل…';
      await joinWithCode(code);
    } catch (error) {
      if (error?.message && !/detect/i.test(error.message)) {
        stopQrScan();
        setStatus('error', error.message);
        toast(error.message, 'warning');
      }
    }
  }, 350);
}
async function scanQrImage(file) {
  if (!file) return;
  if (!('BarcodeDetector' in window)) throw new Error('قراءة صورة QR مش مدعومة هنا. اكتب الكود يدوي.');
  const detector = new BarcodeDetector({formats:['qr_code']});
  const bitmap = await createImageBitmap(file);
  const codes = await detector.detect(bitmap);
  const code = extractCodeFromQr(codes?.[0]?.rawValue || '');
  if (!code) throw new Error('ما لقيناش كود محل في الصورة دي.');
  if ($('cloud-shop-code')) $('cloud-shop-code').value = code;
  await joinWithCode(code);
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
  // طلبات متوازية بدل انتظار كل طلب لوحده؛ ده أكبر سبب لبطء Refresh.
  const [shop, member] = await Promise.all([
    getDoc(`shops/${config.shopId}`),
    getDoc(`shops/${config.shopId}/members/${session.uid}`)
  ]);
  if (!shop) throw new Error('المحل ده مش موجود لسه. المدير يعمل «إنشاء محل وكود» الأول.');
  if (!member || member.active === false) throw new Error('الجهاز ده مش مربوط بالمحل أو المدير واقفه. ادخل بكود المحل من تاني أو كلّم المدير.');
  remoteRole = member.role === 'manager' ? 'manager' : 'cashier';
  S?.setItem(ROLE_KEY, remoteRole);
  if (shop.name) config.shopName = shop.name;
  saveConfig();
  const sessionDocs = await listDocs(`shops/${config.shopId}/vaultSessions`);
  const remoteSessions = await Promise.all(sessionDocs.map(async sd => {
    const [withdrawals, privateDoc] = await Promise.all([
      listDocs(`shops/${config.shopId}/vaultSessions/${sd.id}/withdrawals`),
      remoteRole === 'manager'
        ? getDoc(`shops/${config.shopId}/vaultSessions/${sd.id}/private/manager`)
        : Promise.resolve(null)
    ]);
    return remoteToLocalSession(sd, withdrawals, privateDoc, shop);
  }));
  window.CashVault?.mergeRemote?.(remoteSessions, {showRemainingToAll:!!shop.showRemainingToAll, role:remoteRole});
  return shop;
}

async function push() {
  const data = window.CashVault?.data?.();
  if (!data) return 0;
  const isManager = remoteRole === 'manager';
  let pushed = 0;
  const jobs = [];
  if (isManager) {
    jobs.push(patchDoc(`shops/${config.shopId}`, {showRemainingToAll:!!data.settings.showRemainingToAll, updatedAt:nowIso()})
      .then(() => { pushed++; S?.removeItem(SETTINGS_DIRTY_KEY); }));
  }
  for (const s of data.sessions) {
    const base = `shops/${config.shopId}/vaultSessions/${s.id}`;
    const sessionPending = s.syncState === 'pending';
    const pendingWithdrawals = s.withdrawals.filter(w => w.syncState === 'pending' && (isManager || w.createdBy === session.uid || !w.createdBy));
    if (!sessionPending && !pendingWithdrawals.length) continue;
    jobs.push((async () => {
      // مستند اليوم الأول (قواعد الكاشير بتراجعه)، وبعدها الخاص والسحبات معاً.
      if (isManager || !s.createdBy || s.createdBy === session.uid) {
        const pub = {profileId:s.profileId, profileName:s.profileName || '', currency:s.currency, date:s.date,
          status:isManager ? s.status : 'open', createdAt:s.createdAt, updatedAt:s.updatedAt, revision:s.revision,
          deviceId:s.deviceId || '', createdBy:s.createdBy || session.uid, updatedBy:session.uid};
        const deletes = [];
        if (isManager && data.settings.showRemainingToAll) pub.openingAmount = s.openingAmount;
        else if (isManager) deletes.push('openingAmount');
        await patchDoc(base, pub, deletes); pushed++;
      }
      const writes = [];
      if (isManager && sessionPending) {
        writes.push(patchDoc(`${base}/private/manager`, {openingAmount:s.openingAmount, reviewJson:s.review ? JSON.stringify(s.review) : '', revision:s.revision, updatedAt:s.updatedAt, updatedBy:session.uid}));
      }
      pendingWithdrawals.forEach(w => writes.push(patchDoc(`${base}/withdrawals/${w.id}`, {
        person:w.person, reason:w.reason || '', mode:w.mode, directAmount:w.directAmount,
        countsJson:JSON.stringify(w.counts || {}), amount:w.amount,
        status:isManager ? w.status : 'pending', createdAt:w.createdAt, updatedAt:w.updatedAt,
        revision:w.revision, deviceId:w.deviceId || '', createdBy:w.createdBy || session.uid,
        updatedBy:session.uid, deletedAt:w.deletedAt || null
      })));
      await Promise.all(writes);
      pushed += writes.length;
      window.CashVault?.markSynced?.(s.id, s.revision, pendingWithdrawals.map(w => [w.id, w.revision]));
    })());
  }
  await Promise.all(jobs);
  return pushed;
}
async function syncNow(reason = 'manual') {
  if (syncing) {
    // ما نضيّعش طلب فتح القسم/الرجوع/Refresh لو مزامنة شغالة؛
    // بنجمعه في إعادة واحدة بس بعدها، من غير تكرار طلبات.
    if (reason !== 'poll') { queuedSyncReason = reason; queuedSyncAt = Date.now(); }
    return;
  }
  if (reason === 'poll' && Date.now() - lastSyncFinishedAt < 4000) return;
  readForm(false);
  if (!configured()) { setStatus('setup', 'المدير يعمل محل ويطلع كود، والكاشير يدخل الكود أو يمسح QR.'); return; }
  if (!session) { setStatus('setup', 'ادخل بكود المحل الأول.'); return; }
  if (!navigator.onLine) { setStatus('offline', statusText()); return; }
  syncing = true; syncStartedAt = Date.now(); setStatus('syncing', 'بنزامن سحب الخزنة…');
  try {
    await pull();
    const mustPush = pendingCount() > 0
      || S?.getItem(SETTINGS_DIRTY_KEY) === '1'
      || ['manual','change','start','online','shop-created','joined'].includes(reason);
    const pushed = mustPush ? await push() : 0;
    // سحب تاني بس لو فعلاً رفعنا حاجة، عشان نلقط أي تغيير وصل في نفس اللحظة.
    if (pushed) await pull();
    savePushTokenToCloud().catch(() => {});
    status.lastSyncAt = nowIso();
    S?.setItem(LAST_SYNC_KEY, status.lastSyncAt);
    setStatus('ok', `المزامنة شغالة ✅ آخر مزامنة ${new Date(status.lastSyncAt).toLocaleTimeString('ar-EG')}`);
  } catch (e) {
    setStatus('error', e.message || 'المزامنة ما كملتش. الشغل محفوظ محلياً وهيتحاول تاني.');
    if (reason === 'manual' || reason === 'shop-created') toast(status.text, 'warning');
  } finally {
    syncing = false;
    lastSyncFinishedAt = Date.now();
    renderStatus();
    if (queuedSyncReason) {
      const next = queuedSyncReason;
      const queuedAt = queuedSyncAt;
      queuedSyncReason = ''; queuedSyncAt = 0;
      // visibility+focus+pageshow بييجوا مع بعض عند الرجوع؛ دول طلب واحد
      // مش تلاتة، فما نعيدش المزامنة اللي لسه مخلصة لنفس اللحظة.
      if (next === 'manual' || queuedAt - syncStartedAt >= 1500) syncNow(next);
    }
  }
}
function scheduleSync() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => syncNow('change'), 250);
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
    : 'الإشعارات مفعّلة والتوكن محفوظ على الجهاز ده. هيتحفظ في حساب المحل بعد الدخول بالكود وربط المحل ونشر قواعد الأمان المحدثة.';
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
  Object.assign(config, DEFAULT_FIREBASE_CONFIG);
  if ($('cloud-display-name')) config.displayName = $('cloud-display-name').value.trim().slice(0, 80);
  config.shopName = derivedShopName();
  if (save) saveConfig();
  renderStatus();
}
function renderStatus() {
  const el = $('cloud-sync-status'); if (!el) return;
  const p = pendingCount();
  el.className = 'adv-status ' + (status.state === 'ok' ? 'ok' : 'warn');
  el.textContent = statusText();
  const account = $('cloud-account-status');
  if (account) account.innerHTML = session && configured()
    ? `الجهاز مربوط بمحل <b>${esc(config.shopName || derivedShopName())}</b>${remoteRole ? ` — ${remoteRole === 'manager' ? '👑 مدير' : '👤 كاشير'}` : ''}<br>هيظهر باسم: <b>${esc(config.displayName || derivedDisplayName(remoteRole || 'cashier'))}</b>`
    : 'لسه ما دخلتش محل بالكود.';
  const pending = $('cloud-pending-status');
  if (pending) pending.textContent = p ? `فيه ${p} حركة محلية مستنية المزامنة، ومحفوظة على الجهاز.` : 'ما فيش حركات مستنية المزامنة.';
  const lastSync = $('cloud-last-sync');
  if (lastSync) lastSync.textContent = status.lastSyncAt
    ? `آخر مزامنة: ${new Date(status.lastSyncAt).toLocaleString('ar-EG')}`
    : 'لسه ما حصلتش مزامنة ناجحة على الجهاز ده.';
  const managerBox = $('cloud-manager-box');
  if (managerBox) managerBox.hidden = remoteRole !== 'manager';
  const inviteBox = $('cloud-invite-code-box');
  if (inviteBox) inviteBox.hidden = !(remoteRole === 'manager' && config.inviteCode);
  const inviteText = $('cloud-invite-code-text');
  if (inviteText) inviteText.textContent = config.inviteCode || '';
  const qrBox = $('cloud-invite-qr');
  if (qrBox && remoteRole === 'manager' && config.inviteCode && window.CashQr) {
    qrBox.innerHTML = window.CashQr.svg(`CASHSHOP:${normalizeCode(config.inviteCode)}`, {label:'QR كود دخول الكاشير'});
  } else if (qrBox) qrBox.innerHTML = '';
  const recoveryBox = $('cloud-recovery-code-box');
  if (recoveryBox) recoveryBox.hidden = !(remoteRole === 'manager' && config.recoveryCode);
  const recoveryText = $('cloud-recovery-code-text');
  if (recoveryText) recoveryText.textContent = config.recoveryCode || '';
  const loginStatus = $('login-sync-status');
  if (loginStatus) {
    loginStatus.className = 'adv-status ' + (status.state === 'ok' ? 'ok' : 'warn');
    loginStatus.textContent = statusText();
  }
  const loginInviteBox = $('login-invite-box');
  if (loginInviteBox) loginInviteBox.hidden = !(remoteRole === 'manager' && config.inviteCode);
  const loginInviteText = $('login-invite-code-text');
  if (loginInviteText) loginInviteText.textContent = config.inviteCode || '';
  const loginQr = $('login-invite-qr');
  if (loginQr && remoteRole === 'manager' && config.inviteCode && window.CashQr) {
    loginQr.innerHTML = window.CashQr.svg(`CASHSHOP:${normalizeCode(config.inviteCode)}`, {label:'QR كود دخول الكاشير'});
  } else if (loginQr) loginQr.innerHTML = '';
  const loginRecoveryBox = $('login-recovery-box');
  if (loginRecoveryBox) loginRecoveryBox.hidden = !(remoteRole === 'manager' && config.recoveryCode);
  const loginRecoveryText = $('login-recovery-code-text');
  if (loginRecoveryText) loginRecoveryText.textContent = config.recoveryCode || '';
  renderMembers();
  renderPush();
}


/* ---------- Serial / QR login screen (like Bayan Mobile Lite) ---------- */
let loginBound = false;
function loginGateSatisfied() {
  // الدخول للتطبيق بعد التسجيل بالكود/QR أو إنشاء محل، أو اختيار
  // «الدخول محلياً» صراحة. البيانات القديمة ما تتمسحش، لكنها لوحدها
  // مش بديل عن التسجيل أو الاختيار المحلي في أول فتح.
  return (configured() && !!(session?.uid && session?.refreshToken))
    || S?.getItem(LOGIN_CHOICE_KEY) === 'local';
}
function showLogin(force = false) {
  const screen = $('serial-login-screen');
  if (!screen) return;
  bindLogin();
  const close = $('login-close-btn');
  // زر الإغلاق للفتح الاختياري من الإعدادات بس، وبعد ما البوابة تكون
  // عدّت أصلاً. في أول فتح أو بعد فصل الجهاز مفيش إغلاق يتجاوز التسجيل.
  if (close) close.hidden = !(force && loginGateSatisfied());
  const success = $('login-success-box');
  if (success && !configured()) success.hidden = true;
  screen.hidden = false;
  document.documentElement.classList.add('serial-login-required');
  document.body.classList.add('serial-login-open');
  renderStatus();
  setTimeout(() => $('cloud-shop-code')?.focus({preventScroll:true}), 50);
}
function hideLogin() {
  if (!loginGateSatisfied()) { showLogin(false); return; }
  stopQrScan();
  const screen = $('serial-login-screen');
  if (screen) screen.hidden = true;
  document.documentElement.classList.remove('serial-login-required');
  document.body.classList.remove('serial-login-open');
}
function maybeShowLoginGate() {
  // الجهاز المربوط أو اللي اختار محلي صراحة قبل كده يدخل على طول.
  // أي جهاز تاني، حتى لو عليه بيانات قديمة، يقف عند شاشة التسجيل
  // أول مرة ويختار: كود/QR، إنشاء محل، أو دخول محلي صريح.
  if (loginGateSatisfied()) { hideLogin(); return; }
  showLogin(false);
}
function showLoginSuccess(role, showCodes = false) {
  S?.setItem(LOGIN_CHOICE_KEY, 'linked');
  const screen = $('serial-login-screen');
  if (!screen || screen.hidden) return;
  const box = $('login-success-box');
  const title = $('login-success-title');
  const text = $('login-success-text');
  if (title) title.textContent = role === 'manager' ? 'دخلت كمدير 👑' : 'دخلت المحل بالكود ✅';
  if (text) text.textContent = showCodes
    ? 'احفظ كود الكاشير وQR للي هيشتغلوا، وكود الاسترداد بره الموبايل. تقدر ترجع لهم من الإعدادات > البيانات > المزامنة.'
    : 'الجهاز بقى مربوط بالمحل، والسحبات هتتزامن أول ما النت يكون موجود.';
  if (box) {
    box.hidden = false;
    box.scrollIntoView({behavior:'smooth', block:'nearest'});
  }
  renderStatus();
}
function bindLogin() {
  if (loginBound) return;
  const screen = $('serial-login-screen');
  if (!screen) return;
  loginBound = true;
  const nameSelect = $('cloud-display-name');
  if (nameSelect) {
    const names = [...new Set([config.displayName, S?.getItem('userName'), 'كاشير', 'المدير']
      .map(value => String(value || '').trim()).filter(Boolean))];
    const selected = config.displayName || S?.getItem('userName') || 'كاشير';
    nameSelect.innerHTML = names.map(name =>
      `<option value="${esc(name)}" ${name === selected ? 'selected' : ''}>${esc(name)}</option>`).join('');
    nameSelect.addEventListener('change', () => readForm());
  }
  $('cloud-create-shop')?.addEventListener('click', () => run(createShop));
  $('cloud-join-code')?.addEventListener('click', () => run(() => joinWithCode()));
  $('cloud-shop-code')?.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); run(() => joinWithCode()); }
  });
  $('cloud-scan-qr')?.addEventListener('click', () => run(scanQr));
  $('cloud-stop-qr')?.addEventListener('click', stopQrScan);
  $('cloud-qr-image-btn')?.addEventListener('click', () => $('cloud-qr-image')?.click());
  $('cloud-qr-image')?.addEventListener('change', event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    run(() => scanQrImage(file));
  });
  $('login-local-btn')?.addEventListener('click', () => {
    S?.setItem(LOGIN_CHOICE_KEY, 'local');
    hideLogin();
    toast('دخلت محلياً. تقدر تربط المحل بعدين من الإعدادات > البيانات > المزامنة.');
  });
  $('login-enter-btn')?.addEventListener('click', hideLogin);
  $('login-close-btn')?.addEventListener('click', hideLogin);
}

function inject() {
  // شيل أي إيميل قديم من إعدادات المزامنة؛ الدخول بقى بالكود بس.
  delete config.email;
  saveConfig();
  bindLogin();
  const data = $('tab-data');
  if (!data || $('cloud-sync-card')) { renderStatus(); maybeShowLoginGate(); return; }
  data.insertAdjacentHTML('afterbegin', `
  <details id="cloud-sync-card" class="neu-card settings-accordion" open>
    <summary class="neu-card-title"><span class="title-wrap"><i class="fas fa-cloud"></i><span>المزامنة السحابية لسحب الخزنة</span><span class="vault-new">NEW</span></span><i class="fas fa-chevron-down accordion-arrow"></i></summary>
    <div class="accordion-content cloud-sync">
      <div id="cloud-sync-status" class="adv-status warn"></div>
      <p id="cloud-account-status"></p>
      <p id="cloud-pending-status"></p>
      <p id="cloud-last-sync"></p>
      <div class="adv-grid">
        <button class="adv-btn primary" id="cloud-open-login" type="button">شاشة الدخول بالكود وQR</button>
        <button class="adv-btn" id="cloud-sync-now" type="button">مزامنة الآن</button>
      </div>
      <div class="cloud-warning">
        ⚠️ الكود زي مفتاح المحل. كود استرداد المدير أخطر، فما تبعتوش لحد واحفظه بره الموبايل.
        لو الكود اتسرب، غيّره فوراً ووقف أي جهاز غريب من قائمة الأجهزة.
      </div>
      <div id="cloud-manager-box" hidden>
        <h3>👑 كود الكاشير</h3>
        <div id="cloud-invite-code-box" class="cloud-code-box" hidden>
          <span>ابعت الكود ده أو خلي الكاشير يمسح QR:</span>
          <strong id="cloud-invite-code-text" dir="ltr"></strong>
          <div id="cloud-invite-qr" style="width:min(240px,80vw);margin:12px auto 0"></div>
        </div>
        <div class="adv-grid">
          <button class="adv-btn" id="cloud-copy-code" type="button">نسخ كود الكاشير</button>
          <button class="adv-btn" id="cloud-rotate-code" type="button">تغيير كود الكاشير</button>
          <button class="adv-btn" id="cloud-revoke-code" type="button">إلغاء كود الكاشير</button>
          <button class="adv-btn" id="cloud-refresh-members" type="button">تحديث قائمة الأجهزة</button>
        </div>
        <h3>🔐 كود استرداد المدير</h3>
        <div id="cloud-recovery-code-box" class="cloud-code-box" hidden>
          <span>احفظه بره الموبايل وما تبعتوش لحد:</span>
          <strong id="cloud-recovery-code-text" dir="ltr"></strong>
        </div>
        <div class="adv-grid">
          <button class="adv-btn" id="cloud-copy-recovery" type="button">نسخ كود الاسترداد</button>
          <button class="adv-btn" id="cloud-rotate-recovery" type="button">تغيير كود الاسترداد</button>
        </div>
        <h3>📱 الأجهزة اللي دخلت المحل</h3>
        <div id="cloud-members-list"></div>
      </div>
      <div id="cloud-push-box">
        <h3>🔔 إشعارات الجهاز</h3>
        <label class="cloud-push-toggle"><input id="cloud-push-enabled" type="checkbox"> تفعيل إشعارات Web Push على الجهاز ده</label>
        <p id="cloud-push-status"></p>
        <p>تفعيل الإشعارات بيحفظ توكن الجهاز بس. الإرسال التلقائي عند كل سحب لسه مش شغال، لأنه محتاج خدمة إرسال من سيرفر، وCloud Functions في Firebase محتاجة خطة Blaze. مش هنفعّل أي خطة مدفوعة.</p>
      </div>
      <button class="adv-btn" id="cloud-sign-out" type="button" style="width:100%">فصل الجهاز ده من المزامنة</button>
      <p>الأكواد وتوكن الإشعارات مش بيدخلوا النسخة الاحتياطية. لو فصلت الجهاز أو النت قطع، بيانات الخزنة المحلية ما تتمسحش.</p>
    </div>
  </details>`);
  $('cloud-open-login')?.addEventListener('click', () => {
    const modal = $('settings-modal');
    if (modal) modal.style.display = 'none';
    showLogin(true);
  });
  $('cloud-sync-now')?.addEventListener('click', () => syncNow('manual'));
  $('cloud-copy-code')?.addEventListener('click', async () => {
    await navigator.clipboard?.writeText(config.inviteCode || '');
    toast(config.inviteCode ? 'اتنسخ كود الكاشير.' : 'لسه ما فيش كود كاشير.', config.inviteCode ? 'success' : 'warning');
  });
  $('cloud-copy-recovery')?.addEventListener('click', async () => {
    await navigator.clipboard?.writeText(config.recoveryCode || '');
    toast(config.recoveryCode ? 'اتنسخ كود الاسترداد. احفظه بره الموبايل.' : 'لسه ما فيش كود استرداد.', config.recoveryCode ? 'success' : 'warning');
  });
  $('cloud-rotate-code')?.addEventListener('click', () => run(() => rotateCode('cashier')));
  $('cloud-revoke-code')?.addEventListener('click', () => run(revokeCashierCode));
  $('cloud-rotate-recovery')?.addEventListener('click', () => run(() => rotateCode('manager')));
  $('cloud-refresh-members')?.addEventListener('click', () => run(refreshMembers));
  $('cloud-sign-out')?.addEventListener('click', async () => {
    stopQrScan();
    if (S?.getItem(PUSH_ENABLED_KEY) === 'true') {
      S?.setItem(PUSH_ENABLED_KEY, 'false');
      try { await savePushTokenToCloud(); } catch { /* الفصل المحلي يكمل */ }
      S?.setItem(PUSH_ENABLED_KEY, 'true');
      S?.removeItem(PUSH_CLOUD_SIGNATURE_KEY);
    }
    session = null; remoteRole = ''; membersCache = [];
    config.shopId = ''; config.inviteCode = ''; config.inviteHash = '';
    config.recoveryCode = ''; config.recoveryHash = '';
    saveSession(); saveConfig(); S?.removeItem(ROLE_KEY); S?.removeItem(LAST_SYNC_KEY); S?.removeItem(SETTINGS_DIRTY_KEY); S?.removeItem(LOGIN_CHOICE_KEY); status.lastSyncAt = null;
    setStatus('setup', 'اتفصل الجهاز من المزامنة. بيانات الخزنة المحلية زي ما هي، والدخول تاني بالكود.');
    renderPush();
    const modal = $('settings-modal');
    if (modal) modal.style.display = 'none';
    // بعد الفصل لازم تسجيل بالكود/QR أو اختيار محلي صريح، من غير زر إغلاق.
    showLogin(false);
  });
  $('cloud-push-enabled')?.addEventListener('change', event => {
    const action = event.target.checked ? enablePush : disablePush;
    run(action).finally(renderPush);
  });
  renderStatus();
  maybeShowLoginGate();
  refreshPushToken().catch(() => {});
  if (configured() && session && navigator.onLine) {
    syncNow('start');
    if (remoteRole === 'manager') refreshMembers().catch(() => {});
  }
}

if (typeof window !== 'undefined') {
  window.CashSync = {syncNow, statusText, role:() => remoteRole, uid:() => session?.uid || '', configured, firebaseConfigured, pendingCount, enablePush, disablePush, joinWithCode, createShop, showLogin, hideLogin};
  document.addEventListener('DOMContentLoaded', () => setTimeout(inject, 0));
  if (document.readyState !== 'loading') setTimeout(inject, 0);
  document.addEventListener('cash-vault-changed', e => {
    renderStatus();
    if (e.detail?.reason === 'vault-settings') S?.setItem(SETTINGS_DIRTY_KEY, '1');
    if (e.detail?.reason !== 'vault-remote-merge') scheduleSync();
  });
  // تحديث فوري عند فتح الخزنة/السجل/الإعدادات، من غير انتظار دورة الفحص.
  document.addEventListener('cash-section-opened', e => {
    if (['vault','history','settings','profile'].includes(e.detail?.target)) syncNow('section-open');
  });
  window.addEventListener('online', () => syncNow('online'));
  window.addEventListener('offline', () => setStatus('offline', statusText()));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow('visible'); });
  window.addEventListener('focus', () => syncNow('visible'));
  window.addEventListener('pageshow', () => syncNow('visible'));
  // شبه لحظي من غير استهلاك زيادة: فحص كل 5 ثواني وانت فاتح الخزنة أو
  // الإعدادات، وكل 20 ثانية في باقي الأقسام، ووقوف كامل والتطبيق مخفي.
  // (المستمع اللحظي الحقيقي محتاج مكتبة Firestore وحساب دخول مختلف عن
  // حساب الجهاز الحالي بالكود، فمش هنكسر ربط الأجهزة الحالي عشان نفعّله.)
  const pollLoop = () => {
    const relevant = document.body.classList.contains('vault-open')
      || $('settings-modal')?.style.display === 'flex';
    pollTimer = setTimeout(() => {
      if (!document.hidden) syncNow('poll');
      pollLoop();
    }, document.hidden ? 15000 : (relevant ? 5000 : 20000));
  };
  pollLoop();
}
if (typeof module !== 'undefined') module.exports = {encodeFields, decodeFields, encodeValue, decodeValue, DEFAULT_FIREBASE_CONFIG, DEFAULT_VAPID_PUBLIC_KEY, normalizeCode, formatCode, isShopCode, randomCode, codeHash, extractCodeFromQr};
})();
