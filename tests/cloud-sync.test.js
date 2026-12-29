const assert=require('assert');
const fs=require('fs');
// sync.js touches crypto at load only inside uid; browser guards keep Node load safe.
global.crypto=require('crypto').webcrypto;
const {encodeFields,decodeFields}=require('../sync.js');
const encoded=encodeFields({name:'عمرو',amount:123.45,count:3,active:true,deletedAt:null});
assert.deepStrictEqual(decodeFields(encoded),{name:'عمرو',amount:123.45,count:3,active:true,deletedAt:null});
const rules=fs.readFileSync('firestore.rules','utf8');
assert.match(rules,/match \/private\/\{privateId\}/);
assert.match(rules,/allow get, list: if isManager\(shopId\)/);
assert.match(rules,/resource\.data\.createdBy == request\.auth\.uid/);
assert.match(rules,/vaultSessions\/\$\(sessionId\)\)\.data\.status == 'open'/);
assert.match(rules,/allow read, write: if false/);
const sync=fs.readFileSync('sync.js','utf8');
assert.doesNotMatch(sync,/localStorage\.clear|removeItem\('vaultWithdrawalsV1'\)/);
assert.match(sync,/private\/manager/);
assert.match(sync,/navigator\.onLine/);
assert.match(sync,/pollLoop/);
const vault=fs.readFileSync('vault.js','utf8');
assert.match(vault,/mergeRemote/);
assert.match(vault,/openingKnown/);
assert.match(vault,/deletedAt/);
console.log('cloud sync tests passed');

// Firebase defaults + Web Push: no manual Project ID/API Key for Amr/cashiers.
const {DEFAULT_FIREBASE_CONFIG,DEFAULT_VAPID_PUBLIC_KEY}=require('../sync.js');
assert.deepStrictEqual(DEFAULT_FIREBASE_CONFIG,{
  apiKey:'AIzaSyCUmTsa2z1-m3BGwP7TNRRnzeE1k11p0nY',
  authDomain:'cash-counter-money.firebaseapp.com',
  projectId:'cash-counter-money',
  messagingSenderId:'32295095996',
  appId:'1:32295095996:web:77fb2e31b917c37ba18ab9'
});
assert.strictEqual(DEFAULT_VAPID_PUBLIC_KEY,'BDZLj2cmZLKCRLM9X627sdl1-QA44Bm6SP8HfEE8sxsB_fn9YA9bSDF_WJzduXwcf6ZNg2xFRLJb7JoE5NHJOOc');
assert.doesNotMatch(sync,/cloud-project-id|cloud-api-key|Firebase Project ID|Firebase Web API Key/);
assert.match(sync,/Notification\.requestPermission\(\)/);
assert.match(sync,/getToken\(messaging/);
assert.match(sync,/vapidKey:DEFAULT_VAPID_PUBLIC_KEY/);
assert.match(sync,/firebase-messaging-sw\.js/);
assert.match(sync,/members\/\$\{session\.uid\}\/devices/);
assert.match(sync,/Cloud Functions.*Blaze/);
const messagingSw=fs.readFileSync('firebase-messaging-sw.js','utf8');
assert.match(messagingSw,/onBackgroundMessage/);
assert.match(messagingSw,/notificationclick/);
assert.match(messagingSw,/cash-counter-money/);
const appSw=fs.readFileSync('sw.js','utf8');
assert.match(appSw,/\.\/firebase-messaging-sw\.js/);
assert.match(appSw,/addEventListener\('push'/);
assert.match(appSw,/addEventListener\('notificationclick'/);
assert.match(rules,/match \/devices\/\{deviceId\}/);
assert.match(rules,/memberUid == request\.auth\.uid/);
console.log('firebase defaults + web push tests passed');
assert.doesNotMatch(appSw,/webfonts\/fa-/);
console.log('offline precache has no missing webfont files');

// Code-only sync + QR: no email/password fields, anonymous device account.
(async () => {
  const {normalizeCode,formatCode,isShopCode,randomCode,codeHash,extractCodeFromQr}=require('../sync.js');
  const cashierCode=randomCode('cashier');
  const managerCode=randomCode('manager');
  assert.match(cashierCode,/^K(?:-[A-HJ-KM-NP-Z2-9]{4}){4}$/);
  assert.match(managerCode,/^M(?:-[A-HJ-KM-NP-Z2-9]{4}){4}$/);
  assert.strictEqual(isShopCode(cashierCode.toLowerCase()),true);
  assert.strictEqual(formatCode(normalizeCode(cashierCode)),cashierCode);
  assert.strictEqual(extractCodeFromQr(`CASHSHOP:${normalizeCode(cashierCode)}`),cashierCode);
  assert.match(await codeHash(cashierCode),/^[a-f0-9]{64}$/);
  assert.doesNotMatch(sync,/cloud-email|cloud-password|cloud-shop-id|cloud-cashier-uid|signInWithPassword|accounts:signUp', \{email/);
  assert.match(sync,/accounts:signUp', \{returnSecureToken:true\}/);
  assert.match(sync,/shopInvites\/\$\{hash\}/);
  assert.match(sync,/BarcodeDetector/);
  assert.match(sync,/getUserMedia/);
  assert.match(sync,/CashQr\.svg/);
  assert.match(rules,/match \/shopInvites\/\{inviteHash\}/);
  assert.match(rules,/validInvite\(shopId, request\.resource\.data\.role\)/);
  const qr=require('../qr.js');
  const payload=`CASHSHOP:${normalizeCode(cashierCode)}`;
  const modules=qr.matrix(payload);
  assert.strictEqual(modules.length,29);
  assert(modules.every(row=>row.length===29&&row.every(value=>value===0||value===1)));
  assert.match(qr.svg(payload),/^<svg /);
  const style=fs.readFileSync('style.css','utf8');
  assert.match(style,/Settings\/profile fields: one border, icon separated from text/);
  assert.match(style,/#settings-menu \.account-field-wrap>input\.account-field-input\{[\s\S]*?border:0!important/);
  assert.match(style,/#settings-menu \.account-field-wrap>i\{[\s\S]*?position:static!important/);
  const index=fs.readFileSync('index.html','utf8');
  assert.match(index,/qr\.js\?v=6\.8\.2/);
  assert.match(appSw,/\.\/qr\.js/);
  console.log('code-only sync + QR + settings fields tests passed');
})().catch(error => { console.error(error); process.exit(1); });


// 6.8.2 — sections start at top; sync is immediate and coalesced.
{
  const index2=fs.readFileSync('index.html','utf8');
  const style2=fs.readFileSync('style.css','utf8');
  const script2=fs.readFileSync('script.js','utf8');
  assert.match(index2,/container main-container/);
  assert.match(index2,/container math-container/);
  assert.match(style2,/body\.section-open \.main-container\{display:none!important\}/);
  assert.match(style2,/body:not\(\.math-open\) \.math-container\{display:none!important\}/);
  assert.match(script2,/cash-section-opened/);
  assert.match(sync,/queuedSyncReason/);
  assert.match(sync,/Promise\.all\(\[\s*getDoc/);
  assert.match(sync,/cash-section-opened/);
  assert.match(sync,/pageshow/);
  assert.match(sync,/LAST_SYNC_KEY/);
  assert.match(sync,/relevant \? 5000 : 20000/);
  assert.doesNotMatch(sync,/setTimeout\(\(\) => syncNow\('start'\), 1200\)/);
  assert.doesNotMatch(sync,/syncNow\('poll'\).*60000/);
  console.log('top-gap + fast sync tests passed');
}
