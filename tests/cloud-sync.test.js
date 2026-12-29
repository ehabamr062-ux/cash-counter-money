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
assert.match(sync,/setInterval/);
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
