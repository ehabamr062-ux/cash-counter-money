(() => {
'use strict';
const S=window.AppStorage; if(!S)return;
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const parse=(k,f)=>{try{const v=JSON.parse(S.getItem(k)||'');return v??f}catch{return f}};
const fmt=v=>Number(v||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const money=v=>Math.max(0,Math.round((Number(v)||0)*100)/100);
const today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const uid=prefix=>prefix+'-'+(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10));
const denominations={egp:[200,100,50,20,10,5,1,.5,.25],usd:[100,50,20,10,5,1,.5,.25,.1,.05],eur:[500,200,100,50,20,10,5,2,1,.5,.2,.1,.05,.02,.01]};
const currencyNames={egp:'جنيه',usd:'دولار',eur:'يورو'};
const currency=()=>['egp','usd','eur'].includes(S.getItem('selectedCurrency'))?S.getItem('selectedCurrency'):'egp';
const profileId=()=>S.getItem('activeCashProfileId')||'default';
const role=()=>window.CashAdvanced?.role?.()||'manager';
const isManager=()=>role()!=='cashier'&&window.CashSync?.role?.()!=='cashier';
const cloudUid=()=>window.CashSync?.uid?.()||'';
let deviceId=S.getItem('cashDeviceId'); if(!deviceId){deviceId=uid('device');S.setItem('cashDeviceId',deviceId)}

function cleanCounts(code,raw){
 const counts={};
 (denominations[code]||denominations.egp).forEach(v=>{
  const n=Math.max(0,Math.min(1000000,Math.floor(Number(raw?.[String(v)])||0)));
  if(n)counts[String(v)]=n;
 });
 return counts;
}
function amountOf(entry,code){
 if(!entry)return 0;
 if(entry.mode!=='categories')return money(entry.directAmount);
 let piasters=0;
 (denominations[code]||denominations.egp).forEach(v=>{
  piasters+=Math.round(v*100)*Math.max(0,Math.floor(Number(entry.counts?.[String(v)])||0));
 });
 return piasters/100;
}
function cleanWithdrawal(code,x){
 if(!x||typeof x!=='object')return null;
 const mode=x.mode==='categories'?'categories':'direct';
 const item={
  id:String(x.id||uid('withdrawal')).slice(0,80),
  person:String(x.person||'').trim().slice(0,80),
  reason:String(x.reason||'').trim().slice(0,160),
  mode,
  directAmount:money(x.directAmount),
  counts:cleanCounts(code,x.counts),
  status:x.status==='reviewed'?'reviewed':'pending',
  createdAt:String(x.createdAt||new Date().toISOString()).slice(0,40),
  updatedAt:String(x.updatedAt||x.createdAt||new Date().toISOString()).slice(0,40),
  revision:Math.max(1,Math.floor(Number(x.revision)||1)),
  deviceId:String(x.deviceId||deviceId).slice(0,80),
  syncState:['pending','synced','conflict'].includes(x.syncState)?x.syncState:'pending',
  deletedAt:x.deletedAt?String(x.deletedAt).slice(0,40):null,
  createdBy:String(x.createdBy||'').slice(0,128),
  updatedBy:String(x.updatedBy||x.createdBy||'').slice(0,128)
 };
 item.amount=amountOf(item,code);
 return item.person&&item.amount>0?item:null;
}
function cleanSession(x){
 if(!x||typeof x!=='object')return null;
 const code=['egp','usd','eur'].includes(x.currency)?x.currency:'egp';
 const withdrawals=(Array.isArray(x.withdrawals)?x.withdrawals:[]).map(w=>cleanWithdrawal(code,w)).filter(Boolean).slice(0,5000);
 const openingAmount=money(x.openingAmount);
 const totalWithdrawn=withdrawals.filter(w=>!w.deletedAt).reduce((s,w)=>s+w.amount,0);
 const expectedRemaining=openingAmount-totalWithdrawn;
 const reviewed=x.status==='reviewed';
 const hasReview=reviewed&&x.review&&typeof x.review==='object';
 const countedAmount=hasReview?money(x.review.countedAmount):null;
 return {
  id:String(x.id||uid('vault-session')).slice(0,80),
  profileId:String(x.profileId||'default').slice(0,60),
  profileName:String(x.profileName||'').slice(0,80),
  currency:code,
  date:/^\d{4}-\d{2}-\d{2}$/.test(x.date||'')?x.date:today(),
  openingAmount,
  status:reviewed?'reviewed':'open',
  withdrawals,
  review:hasReview?{
   countedAmount,
   expectedRemaining:money(Math.abs(expectedRemaining))*(expectedRemaining<0?-1:1),
   difference:Math.round((countedAmount-expectedRemaining)*100)/100,
   reviewedAt:String(x.review.reviewedAt||new Date().toISOString()).slice(0,40),
   reviewer:String(x.review.reviewer||'المدير').slice(0,80)
  }:null,
  createdAt:String(x.createdAt||new Date().toISOString()).slice(0,40),
  updatedAt:String(x.updatedAt||x.createdAt||new Date().toISOString()).slice(0,40),
  revision:Math.max(1,Math.floor(Number(x.revision)||1)),
  deviceId:String(x.deviceId||deviceId).slice(0,80),
  syncState:['pending','synced','conflict'].includes(x.syncState)?x.syncState:'pending',
  openingKnown:x.openingKnown!==false,
  createdBy:String(x.createdBy||'').slice(0,128),
  updatedBy:String(x.updatedBy||x.createdBy||'').slice(0,128)
 };
}
function cleanVault(raw){
 const sessions=(Array.isArray(raw?.sessions)?raw.sessions:[]).map(cleanSession).filter(Boolean).slice(0,1000);
 return {
  schema:'cash-vault-withdrawals',
  schemaVersion:1,
  settings:{showRemainingToAll:raw?.settings?.showRemainingToAll===true},
  sync:raw?.sync&&typeof raw.sync==='object'?raw.sync:{enabled:false,provider:null,status:'local-only',deviceId,lastSyncAt:null},
  sessions
 };
}
let vault=cleanVault(parse('vaultWithdrawalsV1',null));
let draft=null;

function persist(reason='vault-withdrawals'){
 vault=cleanVault(vault);
 S.setItem('vaultWithdrawalsV1',JSON.stringify(vault));
 window.scheduleLocalAutoBackup?.(reason);
 document.dispatchEvent(new CustomEvent('cash-vault-changed',{detail:{reason}}));
}
function currentSession(create=false){
 const code=currency(),pid=profileId();
 let session=[...vault.sessions].reverse().find(s=>s.profileId===pid&&s.currency===code&&s.status==='open');
 if(!session&&create){
  const now=new Date().toISOString();
  session=cleanSession({id:uid('vault-session'),profileId:pid,profileName:window.CashFeatures?.activeProfile?.().name||'',currency:code,date:today(),openingAmount:0,openingKnown:isManager(),status:'open',withdrawals:[],createdAt:now,updatedAt:now,revision:1,deviceId,syncState:'pending',createdBy:cloudUid(),updatedBy:cloudUid()});
  vault.sessions.push(session);
 }
 return session||null;
}
function latestReviewed(){
 const code=currency(),pid=profileId();
 return [...vault.sessions].reverse().find(s=>s.profileId===pid&&s.currency===code&&s.status==='reviewed')||null;
}
function totals(session){
 const active=(session?.withdrawals||[]).filter(w=>!w.deletedAt);
 const withdrawn=active.reduce((s,w)=>s+w.amount,0);
 const byPerson=new Map();
 active.forEach(w=>{
  const key=w.person.trim();
  const row=byPerson.get(key)||{person:key,total:0,count:0};
  row.total+=w.amount;row.count++;byPerson.set(key,row);
 });
 return {active,withdrawn,expected:(session?.openingAmount||0)-withdrawn,byPerson:[...byPerson.values()].sort((a,b)=>b.total-a.total)};
}
function canSeeRemaining(){const s=currentSession(false);return isManager()||(vault.settings.showRemainingToAll&&s?.openingKnown!==false)}
function toast(title){window.Swal?.fire({icon:'success',title,toast:true,position:'top-end',showConfirmButton:false,timer:1800})}
const vaultDialogClasses={
 container:'vault-dialog-container',
 popup:'vault-dialog',
 title:'vault-dialog-title',
 htmlContainer:'vault-dialog-html',
 inputLabel:'vault-dialog-label',
 input:'vault-dialog-input',
 actions:'vault-dialog-actions',
 confirmButton:'vault-dialog-confirm',
 cancelButton:'vault-dialog-cancel',
 validationMessage:'vault-dialog-validation'
};
function vaultFire(...args){
 const options=args[0]&&typeof args[0]==='object'
  ?{...args[0]}
  :{title:args[0],text:args[1],icon:args[2]};
 return Swal.fire({
  width:'min(92vw,420px)',
  padding:0,
  ...options,
  customClass:{...vaultDialogClasses,...(options.customClass||{})}
 });
}
function touch(session){
 session.updatedAt=new Date().toISOString();
 session.revision=Math.max(1,Number(session.revision)||1)+1;
 session.syncState='pending';
 if(cloudUid())session.updatedBy=cloudUid();
}

function signed(v){return (Number(v)>0?'+':'')+fmt(v)}
function dateTime(v){const d=new Date(v);return Number.isNaN(d.getTime())?String(v||''):d.toLocaleString('ar-EG')}
function canModifySession(session){return session?.status!=='reviewed'||isManager()}
function recalcReview(session){
 if(!session||session.status!=='reviewed'||!session.review)return;
 const t=totals(session);
 session.review.expectedRemaining=Math.round(t.expected*100)/100;
 session.review.difference=Math.round((session.review.countedAmount-t.expected)*100)/100;
}
function findContext(movementId){
 const id=String(movementId||'');
 if(id.startsWith('vault-withdrawal:')){
  const rest=id.slice('vault-withdrawal:'.length);
  const split=rest.lastIndexOf(':'); if(split<1)return null;
  const session=vault.sessions.find(x=>x.id===rest.slice(0,split));
  const withdrawal=session?.withdrawals.find(w=>w.id===rest.slice(split+1)&&!w.deletedAt);
  return session&&withdrawal?{kind:'withdrawal',session,withdrawal}:null;
 }
 if(id.startsWith('vault-review:')){
  const session=vault.sessions.find(x=>x.id===id.slice('vault-review:'.length));
  return session?.status==='reviewed'&&session.review?{kind:'review',session}:null;
 }
 return null;
}
function countsLines(w,code){
 return Object.entries(w.counts||{}).sort((a,b)=>Number(b[0])-Number(a[0])).map(([value,count])=>`${count} × ${value} ${currencyNames[code]} = ${fmt(Number(value)*Number(count))} ${currencyNames[code]}`);
}
function detailSections(ctx){
 const {session}=ctx,code=session.currency,unit=currencyNames[code],t=totals(session);
 const people=t.byPerson.length?t.byPerson.map(r=>`${r.person}: ${fmt(r.total)} ${unit} (${r.count} ${r.count===1?'سحبة':'سحبات'})`):['لا يوجد سحب مسجل'];
 if(ctx.kind==='withdrawal'){
  const w=ctx.withdrawal;
  const method=w.mode==='categories'?['بالفئات',...countsLines(w,code),`إجمالي الأوراق: ${Object.values(w.counts||{}).reduce((a,b)=>a+Number(b||0),0)}`]:['مبلغ مباشر',`المبلغ المدخل: ${fmt(w.directAmount)} ${unit}`];
  const sections=[
   {title:'بيانات السحب',lines:[`مين خد: ${w.person}`,`المبلغ: ${fmt(w.amount)} ${unit}`,`السبب / الطلبية: ${w.reason||'من غير سبب مكتوب'}`,`التاريخ والوقت: ${dateTime(w.createdAt)}`,`الحالة: ${w.status==='reviewed'?'تمت مراجعة المدير ✅':'لسه للمراجعة ⏳'}`,`العهدة: ${session.profileName||'العهدة الرئيسية'}`]},
   {title:'طريقة السحب',lines:method}
  ];
  if(canSeeRemaining())sections.push(
   {title:'ملخص الخزنة',lines:[`بداية الخزنة: ${fmt(session.openingAmount)} ${unit}`,`إجمالي السحب: ${fmt(t.withdrawn)} ${unit}`,`المتبقي المتوقع: ${fmt(t.expected)} ${unit}`]},
   {title:'كل واحد سحب كام؟',lines:people}
  );else sections.push({title:'ملخص الخزنة',lines:['المتبقي المتوقع يظهر للمدير بس 🔒']});
  return sections;
 }
 const r=session.review,d=r.difference;
 const diffLabel=Math.abs(d)<.01?'مطابق ✅':d>0?`زيادة ${signed(d)} ${unit} 🟢`:`ناقص ${fmt(Math.abs(d))} ${unit} 🔴`;
 const withdrawals=t.active.length?t.active.map(w=>`${w.person} — ${fmt(w.amount)} ${unit} — ${w.reason||'من غير سبب مكتوب'} — ${w.status==='reviewed'?'تمت مراجعته ✅':'لسه للمراجعة ⏳'}`):['لا يوجد سحب مسجل'];
 return [
  {title:'بيانات المراجعة',lines:[`المراجع: ${r.reviewer||'المدير'}`,`تاريخ المراجعة: ${dateTime(r.reviewedAt)}`,`العهدة: ${session.profileName||'العهدة الرئيسية'}`,`الحالة: تمت مراجعة المدير ✅`]},
  {title:'حساب الخزنة',lines:[`بداية الخزنة: ${fmt(session.openingAmount)} ${unit}`,`إجمالي السحب: ${fmt(t.withdrawn)} ${unit}`,`المفروض يفضل: ${fmt(r.expectedRemaining)} ${unit}`,`اللي اتعد في الدرج: ${fmt(r.countedAmount)} ${unit}`,`الفرق: ${diffLabel}`]},
  {title:'كل واحد سحب كام؟',lines:people},
  {title:'تفاصيل السحبات',lines:withdrawals}
 ];
}
function whatsappMessage(ctx){
 if(!ctx)return '';
 const title=ctx.kind==='review'?'👑 *مراجعة مدير الخزنة*':'🏦 *سحب من الخزنة*';
 const clean=v=>String(v??'').replace(/[*_`~]/g,'');
 const body=detailSections(ctx).map(section=>[
  `*${clean(section.title)}*`,
  ...section.lines.map(line=>`• ${clean(line)}`)
 ].join('\n')).join('\n\n━━━━━━━━━━━━━━\n\n');
 return `${title}\n━━━━━━━━━━━━━━\n\n${body}\n\n━━━━━━━━━━━━━━\n⚡ حاسبة النقدية الذكية Pro`;
}
function detailHtml(ctx){
 return `<div class="vault-detail">${detailSections(ctx).map(section=>`<section class="vault-detail-section"><h3>${esc(section.title)}</h3>${section.lines.map(line=>`<div class="vault-detail-line">• ${esc(line)}</div>`).join('')}</section>`).join('')}</div>`;
}
async function viewMovement(ctx){
 await vaultFire({title:ctx.kind==='review'?'👑 تفاصيل مراجعة مدير الخزنة':'🏦 تفاصيل سحب من الخزنة',html:detailHtml(ctx),confirmButtonText:'تمام',width:'min(94vw,560px)'});
}
function shareMovement(ctx){
 window.open('https://api.whatsapp.com/send?text='+encodeURIComponent(whatsappMessage(ctx)),'_blank');
}
function printMovement(ctx){
 const title=ctx.kind==='review'?'مراجعة مدير الخزنة':'سحب من الخزنة';
 const html=`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:80mm auto;margin:4mm}body{font-family:Arial,sans-serif;color:#000;width:72mm;margin:0 auto;font-size:14px;line-height:1.7}h1{font-size:20px;text-align:center;margin:0 0 4px}.sub{text-align:center;border-bottom:2px dashed #000;padding-bottom:8px;margin-bottom:8px}section{border-bottom:1px dashed #555;padding:8px 0}h2{font-size:16px;margin:0 0 5px}.line{padding:2px 0;overflow-wrap:anywhere}.foot{text-align:center;padding-top:10px;font-weight:bold}</style></head><body><h1>${ctx.kind==='review'?'👑':'🏦'} ${esc(title)}</h1><div class="sub">حاسبة النقدية الذكية Pro</div>${detailSections(ctx).map(section=>`<section><h2>${esc(section.title)}</h2>${section.lines.map(line=>`<div class="line">• ${esc(line)}</div>`).join('')}</section>`).join('')}<div class="foot">━━━━━━━━━━━━━━<br>تمت الطباعة من حاسبة النقدية</div></body></html>`;
 const iframe=document.createElement('iframe');
 iframe.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0';
 document.body.appendChild(iframe);
 const doc=iframe.contentWindow.document;doc.open();doc.write(html);doc.close();
 setTimeout(()=>{iframe.contentWindow.focus();iframe.contentWindow.print();setTimeout(()=>iframe.remove(),1000)},150);
}
async function editReview(ctx){
 if(!isManager())return vaultFire('صلاحية مدير','تعديل مراجعة معتمدة للمدير بس.','warning');
 const result=await vaultFire({title:'تعديل مراجعة مدير الخزنة',input:'number',inputLabel:'اللي اتعد فعلاً في الدرج',inputValue:ctx.session.review.countedAmount,inputAttributes:{min:0,step:'0.01',inputmode:'decimal'},showCancelButton:true,confirmButtonText:'حفظ التعديل',cancelButtonText:'إلغاء',inputValidator:v=>v===''||Number(v)<0?'اكتب مبلغ صحيح':undefined});
 if(!result.isConfirmed)return;
 ctx.session.review.countedAmount=money(result.value);
 ctx.session.review.reviewedAt=new Date().toISOString();
 ctx.session.review.reviewer=S.getItem('userName')||ctx.session.review.reviewer||'المدير';
 recalcReview(ctx.session);touch(ctx.session);persist('vault-review-edit');renderVault();toast('تم تعديل مراجعة الخزنة');
}
async function deleteReview(ctx){
 if(!isManager())return vaultFire('صلاحية مدير','حذف مراجعة معتمدة للمدير بس.','warning');
 const result=await vaultFire({title:'حذف مراجعة مدير الخزنة؟',text:'اليوم هيرجع مفتوح، وكل السحبات هترجع لسه للمراجعة. السحبات نفسها مش هتتمسح.',icon:'warning',showCancelButton:true,confirmButtonText:'حذف المراجعة',cancelButtonText:'إلغاء'});
 if(!result.isConfirmed)return;
 ctx.session.status='open';ctx.session.review=null;
 ctx.session.withdrawals.forEach(w=>{if(!w.deletedAt){w.status='pending';w.updatedAt=new Date().toISOString();w.revision++;w.syncState='pending'}});
 touch(ctx.session);persist('vault-review-delete');renderVault();toast('اتحذفت المراجعة ورجع اليوم مفتوح');
}
async function movementAction(action,movementId){
 const ctx=findContext(movementId);
 if(!ctx)return vaultFire('الحركة مش موجودة','ممكن تكون اتحذفت أو اتغيرت. حدّث السجل وحاول تاني.','warning');
 if(action==='view')return viewMovement(ctx);
 if(action==='whatsapp')return shareMovement(ctx);
 if(action==='print')return printMovement(ctx);
 if(action==='edit'){
  if(!canModifySession(ctx.session))return vaultFire('صلاحية مدير','السحب ده اتراجع واعتمد، والتعديل بعده للمدير بس.','warning');
  if(ctx.kind==='review')return editReview(ctx);
  window.handleBottomNav?.('vault',null);
  return openEditor(ctx.withdrawal,ctx.session);
 }
 if(action==='delete'){
  if(!canModifySession(ctx.session))return vaultFire('صلاحية مدير','السحب ده اتراجع واعتمد، والحذف بعده للمدير بس.','warning');
  if(ctx.kind==='review')return deleteReview(ctx);
  return deleteWithdrawal(ctx.withdrawal.id,ctx.session.id);
 }
}

function renderDenominations(){
 const list=$('vault-denominations');if(!list||!draft)return;
 const code=draft.currencyCode||currency();
 list.innerHTML=denominations[code].map(value=>`<div class="vault-denomination-row">
  <div class="vault-denomination-value">${code==='egp'?`<img src="assets/denominations/${value}.svg" alt="فئة ${value} جنيه" loading="lazy" decoding="async">`:''}<strong>${value}</strong><small>${currencyNames[code]}</small></div>
  <label><span>العدد</span><input type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${draft.counts[String(value)]||''}" data-vault-value="${value}" aria-label="عدد فئة ${value}"></label>
  <strong data-vault-row-total="${value}">0.00</strong>
 </div>`).join('');
 updateDraftTotal();
}
function readDraft(){
 if(!draft)return null;
 draft.person=($('vault-person')?.value||'').trim().slice(0,80);
 draft.reason=($('vault-reason')?.value||'').trim().slice(0,160);
 draft.directAmount=money($('vault-direct-amount')?.value);
 draft.counts={};
 document.querySelectorAll('[data-vault-value]').forEach(input=>{
  const n=Math.max(0,Math.floor(Number(input.value)||0));
  if(n)draft.counts[input.dataset.vaultValue]=n;
 });
 draft.amount=amountOf(draft,draft.currencyCode||currency());
 return draft;
}
function updateDraftTotal(){
 if(!draft)return;
 readDraft();
 if($('vault-draft-total'))$('vault-draft-total').textContent=`${fmt(draft.amount)} ${currencyNames[draft.currencyCode||currency()]}`;
 document.querySelectorAll('[data-vault-row-total]').forEach(el=>{
  const value=Number(el.dataset.vaultRowTotal);
  const count=Math.max(0,Math.floor(Number(draft.counts[String(value)])||0));
  el.textContent=fmt(value*count);
 });
}
function renderEditor(){
 const editor=$('vault-editor');if(!editor)return;
 editor.hidden=!draft;
 if(!draft)return;
 $('vault-editor-title').textContent=draft.isNew?'تسجيل سحب جديد':'تعديل السحب';
 $('vault-person').value=draft.person||'';
 $('vault-reason').value=draft.reason||'';
 $('vault-direct-amount').value=draft.directAmount||'';
 $('vault-direct-currency').textContent=currencyNames[draft.currencyCode||currency()];
 $('vault-mode-direct').classList.toggle('active',draft.mode==='direct');
 $('vault-mode-categories').classList.toggle('active',draft.mode==='categories');
 $('vault-direct-panel').hidden=draft.mode!=='direct';
 $('vault-categories-panel').hidden=draft.mode!=='categories';
 renderDenominations();
}

function renderVault(){
 const card=$('vault-card');if(!card)return;
 const session=currentSession(false);
 const reviewed=latestReviewed();
 const code=currency(),unit=currencyNames[code];
 const seeRemaining=canSeeRemaining();
 const manager=isManager();
 const t=totals(session);

 $('vault-sync-note').textContent=window.CashSync?.statusText?.()||'محلي على الجهاز ده دلوقتي — المزامنة السحابية لسه مش مفعّلة.';
 $('vault-opening').value=session?.openingAmount||'';
 $('vault-opening').disabled=!manager;
 $('vault-save-opening').hidden=!manager;
 $('vault-opening-wrap').hidden=!seeRemaining;
 $('vault-summary').innerHTML=session?`
  ${seeRemaining?`<div><span>بداية الخزنة</span><strong>${fmt(session.openingAmount)} ${unit}</strong></div>`:''}
  <div><span>إجمالي السحب لسه للمراجعة</span><strong>${fmt(t.withdrawn)} ${unit}</strong></div>
  ${seeRemaining?`<div class="vault-expected"><span>المتبقي المتوقع</span><strong>${fmt(t.expected)} ${unit}</strong></div>`:'<div class="vault-private"><span>المتبقي المتوقع</span><strong>للمدير بس 🔒</strong></div>'}
 `:'<div class="vault-empty-summary">المدير يبدأ بكتابة مبلغ الخزنة في أول اليوم.</div>';

 $('vault-people').innerHTML=t.byPerson.length?`<h3>كل واحد سحب كام؟</h3>${t.byPerson.map(row=>`<div class="vault-person-row"><div><strong>${esc(row.person)}</strong><small>${row.count} ${row.count===1?'سحبة':'سحبات'}</small></div><strong>${fmt(row.total)} ${unit}</strong></div>`).join('')}`:'';

 $('vault-list').innerHTML=t.active.length?t.active.slice().reverse().map(w=>`<article class="vault-item" data-vault-id="${esc(w.id)}">
   <div class="vault-item-main"><strong>${esc(w.person)}</strong><small>${esc(w.reason||'من غير سبب مكتوب')}</small><small>${esc(new Date(w.createdAt).toLocaleString('ar-EG'))} • ${w.mode==='categories'?'بالفئات: '+Object.entries(w.counts).map(([v,c])=>`${c}×${v}`).join('، '):'مبلغ مباشر'} • لسه للمراجعة</small></div>
   <div class="vault-item-amount">${fmt(w.amount)}<small>${unit}</small></div>
   <div class="vault-item-actions"><button type="button" data-vault-action="edit">✎ تعديل</button><button type="button" class="danger" data-vault-action="delete">🗑 حذف</button></div>
  </article>`).join(''):'<div class="vault-empty">لسه ما فيش سحب متسجل النهاردة.</div>';

 const reviewBox=$('vault-review');
 if(manager&&session){
  reviewBox.hidden=false;
  $('vault-review-expected').textContent=`${fmt(t.expected)} ${unit}`;
  updateReviewDifference();
 }else reviewBox.hidden=true;

 const last=$('vault-last-review');
 if(reviewed?.review&&seeRemaining){
  const d=reviewed.review.difference;
  last.hidden=false;
  last.innerHTML=`<strong>آخر مراجعة مدير</strong><span>المفروض ${fmt(reviewed.review.expectedRemaining)} ${unit} • اللي اتعد ${fmt(reviewed.review.countedAmount)} ${unit} • الفرق ${d>0?'+':''}${fmt(d)} ${unit}</span><small>${esc(new Date(reviewed.review.reviewedAt).toLocaleString('ar-EG'))}</small>`;
 }else last.hidden=true;

 const setting=$('vault-show-remaining-all');
 if(setting){setting.checked=vault.settings.showRemainingToAll;setting.disabled=!manager}
 renderEditor();
}
function updateReviewDifference(){
 const session=currentSession(false);if(!session)return;
 const t=totals(session),counted=money($('vault-counted')?.value),diff=Math.round((counted-t.expected)*100)/100;
 const el=$('vault-review-diff');if(!el)return;
 el.textContent=$('vault-counted')?.value===''?'' : Math.abs(diff)<.01?'✅ مطابق للمتبقي المتوقع':diff>0?`🟢 زيادة ${fmt(diff)} ${currencyNames[currency()]}`:`🔴 ناقص ${fmt(Math.abs(diff))} ${currencyNames[currency()]}`;
 el.className='vault-review-diff '+(Math.abs(diff)<.01?'match':diff>0?'surplus':'deficit');
}
function openEditor(item,session=currentSession(false)){
 const now=new Date().toISOString();
 draft=item?{...JSON.parse(JSON.stringify(item)),isNew:false,sessionId:session?.id||null,currencyCode:session?.currency||currency()}:{id:uid('withdrawal'),person:'',reason:'',mode:'categories',directAmount:0,counts:{},amount:0,status:'pending',createdAt:now,updatedAt:now,revision:1,deviceId,syncState:'pending',deletedAt:null,createdBy:cloudUid(),updatedBy:cloudUid(),isNew:true,sessionId:session?.id||null,currencyCode:session?.currency||currency()};
 renderVault();
 setTimeout(()=>{$('vault-editor')?.scrollIntoView({behavior:'smooth',block:'start'});$('vault-person')?.focus({preventScroll:true})},30);
}
async function saveOpening(){
 if(!isManager())return vaultFire('صلاحية مدير','مبلغ بداية الخزنة للمدير بس.','warning');
 const amount=money($('vault-opening')?.value);
 const session=currentSession(true);
 session.openingAmount=amount;
 session.profileName=window.CashFeatures?.activeProfile?.().name||session.profileName;
 touch(session);persist();renderVault();toast('تم حفظ مبلغ بداية الخزنة');
}
function saveWithdrawal(){
 if(!draft)return;
 readDraft();
 if(!draft.person){vaultFire('مين اللي خد؟','اكتب اسم الشخص اللي سحب الفلوس.','warning');$('vault-person')?.focus();return}
 if(!(draft.amount>0)){vaultFire('المبلغ ناقص','اكتب المبلغ أو عدّ الفئات.','warning');return}
 const session=draft.sessionId?vault.sessions.find(x=>x.id===draft.sessionId):currentSession(true);
 if(!session)return vaultFire('اليوم مش موجود','ممكن يكون اتحذف أو اتغير.','warning');
 if(!canModifySession(session))return vaultFire('صلاحية مدير','السحب ده اتراجع واعتمد، والتعديل بعده للمدير بس.','warning');
 const now=new Date().toISOString();
 const clean=cleanWithdrawal(session.currency,{...draft,updatedAt:now,revision:(Number(draft.revision)||1)+(draft.isNew?0:1),deviceId,syncState:'pending',status:session.status==='reviewed'?'reviewed':'pending',deletedAt:null,createdBy:draft.createdBy||cloudUid(),updatedBy:cloudUid()});
 const index=session.withdrawals.findIndex(w=>w.id===clean.id);
 if(index>=0)session.withdrawals[index]=clean;else session.withdrawals.push(clean);
 recalcReview(session);touch(session);draft=null;persist(session.status==='reviewed'?'vault-reviewed-withdrawal-edit':'vault-withdrawals');renderVault();window.playSound?.('save');toast(session.status==='reviewed'?'اتعدل السحب واتحدثت مراجعة المدير':'اتسجل السحب، ولسه للمراجعة');
 window.scrollTo({top:0,behavior:'smooth'});
}
async function deleteWithdrawal(id,sessionId=null){
 const session=sessionId?vault.sessions.find(x=>x.id===sessionId):currentSession(false);if(!session)return;
 if(!canModifySession(session))return vaultFire('صلاحية مدير','السحب ده اتراجع واعتمد، والحذف بعده للمدير بس.','warning');
 const item=session.withdrawals.find(w=>w.id===id&&!w.deletedAt);if(!item)return;
 const result=await vaultFire({title:'حذف سحب '+item.person+'؟',text:`المبلغ ${fmt(item.amount)} ${currencyNames[session.currency]}.${session.status==='reviewed'?' مراجعة المدير هتتحدث تلقائياً بعد الحذف.':''} الحذف هيتسجل للمزامنة بعدين ومش هيتمسح من النسخة الاحتياطية فوراً.`,icon:'warning',showCancelButton:true,confirmButtonText:'حذف',cancelButtonText:'إلغاء'});
 if(!result.isConfirmed)return;
 item.deletedAt=new Date().toISOString();item.updatedAt=item.deletedAt;item.revision++;item.syncState='pending';
 if(draft?.id===id)draft=null;
 recalcReview(session);touch(session);persist(session.status==='reviewed'?'vault-reviewed-withdrawal-delete':'vault-withdrawals');renderVault();toast('تم حذف السحب');
}
async function reviewSession(){
 if(!isManager())return vaultFire('صلاحية مدير','مراجعة آخر اليوم للمدير بس.','warning');
 const session=currentSession(false);
 if(!session)return vaultFire('ما فيش يوم مفتوح','ابدأ بمبلغ الخزنة وسجل السحب الأول.','info');
 if($('vault-counted')?.value==='')return vaultFire('عدّ الدرج الأول','اكتب المبلغ اللي عديته فعلاً في الدرج.','warning');
 const t=totals(session),counted=money($('vault-counted').value),diff=Math.round((counted-t.expected)*100)/100;
 const result=await vaultFire({
  title:'تأكيد مراجعة المدير',
  html:`<div class="vault-review-confirm"><div><span>بداية الخزنة</span><b>${fmt(session.openingAmount)}</b></div><div><span>إجمالي السحب</span><b>${fmt(t.withdrawn)}</b></div><div><span>المفروض يفضل</span><b>${fmt(t.expected)}</b></div><div><span>اللي اتعد في الدرج</span><b>${fmt(counted)}</b></div><div><span>الفرق</span><b>${diff>0?'+':''}${fmt(diff)} ${currencyNames[currency()]}</b></div><p>بعد التأكيد اليوم هيتقفل والسحب يبقى نهائي.</p></div>`,
  icon:Math.abs(diff)<.01?'success':'warning',showCancelButton:true,confirmButtonText:'اعتماد المراجعة وقفل اليوم',cancelButtonText:'لسه هراجع'
 });
 if(!result.isConfirmed)return;
 const now=new Date().toISOString();
 session.status='reviewed';
 session.review={countedAmount:counted,expectedRemaining:t.expected,difference:diff,reviewedAt:now,reviewer:S.getItem('userName')||'المدير'};
 session.withdrawals.forEach(w=>{if(!w.deletedAt){w.status='reviewed';w.updatedAt=now;w.revision++;w.syncState='pending'}});
 touch(session);draft=null;persist('vault-review');renderVault();window.playSound?.('save');
 vaultFire('تمت المراجعة ✅',Math.abs(diff)<.01?'الدرج مطابق للمتبقي المتوقع.':`الفرق المسجل ${diff>0?'+':''}${fmt(diff)} ${currencyNames[currency()]}.`,'success');
}
async function startNextDay(){
 if(!isManager())return vaultFire('صلاحية مدير','بدء يوم جديد للمدير بس.','warning');
 if(currentSession(false))return vaultFire('اليوم لسه مفتوح','راجع اليوم الحالي واقفله الأول.','info');
 const reviewed=latestReviewed();
 const session=currentSession(true);
 session.openingAmount=reviewed?.review?.countedAmount||0;
 session.date=today();touch(session);persist();renderVault();toast('بدأ يوم خزنة جديد');
}

function movements(options={}){
 const pid=String(options.profileId||profileId());
 const date=String(options.date||'');
 const rows=[];
 vault.sessions.forEach(session=>{
  if(session.profileId!==pid)return;
  session.withdrawals.filter(w=>!w.deletedAt).forEach(w=>{
   const simpleDate=session.date;
   if(date&&simpleDate!==date)return;
   rows.push({
    id:'vault-withdrawal:'+session.id+':'+w.id,
    recordType:'vault-withdrawal',type:'vault-withdrawal',source:'vault',
    profileId:session.profileId,profileName:session.profileName||'',currencyCode:session.currency,
    simpleDate,timestamp:new Date(w.createdAt).toLocaleString('ar-EG'),createdAt:w.createdAt,updatedAt:w.updatedAt,
    total:-w.amount,amount:w.amount,totalPapers:Object.values(w.counts||{}).reduce((a,b)=>a+Number(b||0),0),
    details:w.counts||{},note:`سحب من الخزنة — ${w.person}${w.reason?' — '+w.reason:''}`,
    person:w.person,reason:w.reason,status:w.status,sessionId:session.id,withdrawalId:w.id,mode:w.mode,directAmount:w.directAmount,counts:w.counts,sessionStatus:session.status,canModify:canModifySession(session),openingAmount:session.openingAmount,totalWithdrawn:totals(session).withdrawn,expectedRemaining:totals(session).expected,byPerson:totals(session).byPerson,
    statusLabel:w.status==='reviewed'?'تمت مراجعة المدير ✅':'لسه للمراجعة ⏳'
   });
  });
  if(session.status==='reviewed'&&session.review&&(!date||session.date===date)){
   const t=totals(session);
   rows.push({
    id:'vault-review:'+session.id,recordType:'vault-review',type:'vault-review',source:'vault',
    profileId:session.profileId,profileName:session.profileName||'',currencyCode:session.currency,
    simpleDate:session.date,timestamp:new Date(session.review.reviewedAt).toLocaleString('ar-EG'),createdAt:session.review.reviewedAt,updatedAt:session.updatedAt,
    total:0,amount:0,totalPapers:0,details:{},
    note:`مراجعة مدير الخزنة — بداية ${fmt(session.openingAmount)}، سحب ${fmt(t.withdrawn)}، مفروض ${fmt(session.review.expectedRemaining)}، اتعد ${fmt(session.review.countedAmount)}، فرق ${session.review.difference>0?'+':''}${fmt(session.review.difference)}`,
    person:session.review.reviewer,reason:'مراجعة آخر اليوم',status:'reviewed',sessionId:session.id,sessionStatus:session.status,canModify:isManager(),byPerson:t.byPerson,withdrawals:t.active.map(w=>({person:w.person,reason:w.reason,amount:w.amount,status:w.status,mode:w.mode,counts:w.counts})),
    statusLabel:'مراجعة مدير ✅',review:{...session.review,openingAmount:session.openingAmount,totalWithdrawn:t.withdrawn}
   });
  }
 });
 return rows.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
}

function inject(){
 if(!$('vault-card')){
  const aside=$('aside-money-card');
  aside?.insertAdjacentHTML('afterend',`<section id="vault-card" class="phase2-card vault-card" hidden aria-label="سحب من الخزنة">
   <div class="vault-head"><div><h2><i class="fas fa-vault"></i> سحب من الخزنة <span class="vault-new">NEW</span></h2><p id="vault-sync-note"></p></div><button id="vault-add-btn" type="button"><i class="fas fa-plus"></i> سحب جديد</button></div>
   <div id="vault-opening-wrap" class="vault-opening-wrap">
    <label for="vault-opening">مبلغ الخزنة في أول اليوم</label>
    <div class="vault-opening-row"><input id="vault-opening" type="number" min="0" step="0.01" inputmode="decimal" placeholder="مثال: 40000"><button id="vault-save-opening" type="button">حفظ البداية</button></div>
   </div>
   <div id="vault-summary" class="vault-summary" aria-live="polite"></div>
   <div id="vault-people" class="vault-people"></div>
   <div id="vault-editor" class="vault-editor" hidden>
    <h3 id="vault-editor-title">تسجيل سحب جديد</h3>
    <label for="vault-person">مين اللي خد الفلوس؟</label>
    <input id="vault-person" type="text" maxlength="80" placeholder="اسم الشخص">
    <label for="vault-reason">السبب / الطلبية</label>
    <input id="vault-reason" type="text" maxlength="160" placeholder="مثال: طلبية بضاعة / فاتورة مورد">
    <div class="vault-mode-switch" role="group" aria-label="طريقة إدخال السحب">
     <button id="vault-mode-categories" type="button" class="active">بالفئات</button>
     <button id="vault-mode-direct" type="button">المبلغ على طول</button>
    </div>
    <div id="vault-categories-panel"><div id="vault-denominations" class="vault-denominations"></div></div>
    <div id="vault-direct-panel" hidden><label for="vault-direct-amount">مبلغ السحب</label><div class="vault-direct-wrap"><input id="vault-direct-amount" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00"><span id="vault-direct-currency">جنيه</span></div></div>
    <div class="vault-draft-total"><span>إجمالي السحبة دي</span><strong id="vault-draft-total">0.00 جنيه</strong></div>
    <div class="vault-actions"><button id="vault-save-btn" type="button">حفظ السحب</button><button id="vault-cancel-btn" type="button">إلغاء</button></div>
   </div>
   <h3 class="vault-list-title">سحبات النهاردة</h3>
   <div id="vault-list" class="vault-list"></div>
   <section id="vault-review" class="vault-review" hidden>
    <h3>👑 مراجعة المدير آخر اليوم</h3>
    <p>السحب مش نهائي لحد ما تعد الدرج وتراجع بنفسك.</p>
    <div class="vault-review-row"><span>المفروض يفضل في الدرج</span><strong id="vault-review-expected">0.00 جنيه</strong></div>
    <label for="vault-counted">اللي عديته فعلاً في الدرج</label>
    <input id="vault-counted" type="number" min="0" step="0.01" inputmode="decimal" placeholder="اكتب عد الدرج">
    <div id="vault-review-diff" class="vault-review-diff" aria-live="polite"></div>
    <button id="vault-review-btn" type="button">اعتماد المراجعة وقفل اليوم</button>
   </section>
   <button id="vault-next-day-btn" type="button" class="vault-next-day">بدء يوم خزنة جديد</button>
   <div id="vault-last-review" class="vault-last-review" hidden></div>
  </section>`);
 }
 if(!$('vault-entry-btn')){
  const profile=$('cash-profile-bar')||$('welcome-msg');
  profile?.insertAdjacentHTML('afterend','<button id="vault-entry-btn" class="vault-entry-btn" type="button"><span><i class="fas fa-vault"></i> سحب من الخزنة</span><span class="vault-new">NEW</span></button>');
 }
 const gen=$('tab-general');
 if(gen&&!$('vault-settings-card')){
  gen.insertAdjacentHTML('beforeend',`<details id="vault-settings-card" class="neu-card settings-accordion" open><summary class="neu-card-title"><span class="title-wrap"><i class="fas fa-vault"></i><span>سحب من الخزنة</span></span><i class="fas fa-chevron-down accordion-arrow"></i></summary><div class="accordion-content"><label class="vault-setting-row" for="vault-show-remaining-all"><span>☑ إظهار المتبقي المتوقع للكل</span><input type="checkbox" id="vault-show-remaining-all"></label><p>من غير الصح، المتبقي يظهر للمدير بس ومش بيتبعت للكاشير في المزامنة. إعدادات المزامنة السحابية في تبويب البيانات.</p></div></details>`);
 }
 const card=$('vault-card');
 if(card&&!card.dataset.ready){
  card.dataset.ready='1';
  $('vault-add-btn')?.addEventListener('click',()=>openEditor(null));
  $('vault-save-opening')?.addEventListener('click',saveOpening);
  $('vault-mode-direct')?.addEventListener('click',()=>{if(draft){readDraft();draft.mode='direct';renderEditor()}});
  $('vault-mode-categories')?.addEventListener('click',()=>{if(draft){readDraft();draft.mode='categories';renderEditor()}});
  card.addEventListener('input',e=>{
   if(draft&&e.target.matches('#vault-person,#vault-reason,#vault-direct-amount,[data-vault-value]'))updateDraftTotal();
   if(e.target.id==='vault-counted')updateReviewDifference();
  });
  $('vault-save-btn')?.addEventListener('click',saveWithdrawal);
  $('vault-cancel-btn')?.addEventListener('click',()=>{draft=null;renderVault()});
  $('vault-review-btn')?.addEventListener('click',reviewSession);
  $('vault-next-day-btn')?.addEventListener('click',startNextDay);
  $('vault-list')?.addEventListener('click',e=>{
   const btn=e.target.closest('[data-vault-action]');if(!btn)return;
   const id=btn.closest('[data-vault-id]')?.dataset.vaultId;
   const item=currentSession(false)?.withdrawals.find(w=>w.id===id&&!w.deletedAt);
   if(!item)return;
   if(btn.dataset.vaultAction==='edit')openEditor(item);
   else if(btn.dataset.vaultAction==='delete')deleteWithdrawal(id,currentSession(false)?.id);
  });
  $('currency-select')?.addEventListener('change',()=>setTimeout(()=>{draft=null;renderVault()},0));
  document.addEventListener('cash-profile-changed',()=>{draft=null;renderVault()});
 }
 $('vault-entry-btn')?.addEventListener('click',()=>window.handleBottomNav?.('vault',null));
 $('vault-show-remaining-all')?.addEventListener('change',e=>{
  if(!isManager()){e.target.checked=vault.settings.showRemainingToAll;vaultFire('صلاحية مدير','إظهار المتبقي للكل قرار المدير بس.','warning');return}
  vault.settings.showRemainingToAll=e.target.checked;persist('vault-settings');renderVault();
 });
 // لو اتبدل وضع الكاشير/المدير والشاشة مفتوحة، حدّث إخفاء المتبقي فوراً.
 const observer=new MutationObserver(()=>{if(!$('vault-card')?.hidden)renderVault()});
 observer.observe(document.body,{attributes:true,attributeFilter:['data-cash-role']});
 renderVault();
}
function mergeVault(imported){
 const incoming=cleanVault(imported);
 const byId=new Map(vault.sessions.map(s=>[s.id,s]));
 incoming.sessions.forEach(session=>{
  const old=byId.get(session.id);
  if(!old||session.revision>old.revision||String(session.updatedAt)>String(old.updatedAt))byId.set(session.id,session);
 });
 vault.sessions=[...byId.values()].slice(-1000);
 // إعداد إظهار المتبقي لا يتغير من دمج نسخة؛ قرار المدير على الجهاز الحالي.
 persist('vault-import-merge');draft=null;renderVault();
}

function newer(a,b){return (Number(a?.revision)||0)>(Number(b?.revision)||0)||((Number(a?.revision)||0)===(Number(b?.revision)||0)&&String(a?.updatedAt||'')>String(b?.updatedAt||''))}
function mergeRemote(remoteSessions,options={}){
 const before=JSON.stringify(vault);
 const incoming=cleanVault({sessions:remoteSessions,settings:vault.settings,sync:vault.sync});
 const byId=new Map(vault.sessions.map(s=>[s.id,s]));
 incoming.sessions.forEach(remote=>{
  const local=byId.get(remote.id);
  if(!local){byId.set(remote.id,remote);return}
  const merged={...local};
  if(newer(remote,local)){
   const keepOpening=remote.openingKnown===false&&local.openingKnown!==false;
   Object.assign(merged,remote,{withdrawals:local.withdrawals});
   if(keepOpening){merged.openingAmount=local.openingAmount;merged.openingKnown=true;if(local.review)merged.review=local.review}
  }
  const wById=new Map((local.withdrawals||[]).map(w=>[w.id,w]));
  (remote.withdrawals||[]).forEach(rw=>{
   const lw=wById.get(rw.id);
   if(!lw||newer(rw,lw))wById.set(rw.id,rw);
  });
  merged.withdrawals=[...wById.values()];
  merged.syncState=merged.syncState==='pending'||merged.withdrawals.some(w=>w.syncState==='pending')?'pending':'synced';
  byId.set(remote.id,merged);
 });
 vault.sessions=[...byId.values()].slice(-1000);
 if(options.role==='cashier')vault.settings.showRemainingToAll=options.showRemainingToAll===true;
 vault=cleanVault(vault);
 if(JSON.stringify(vault)===before)return;
 S.setItem('vaultWithdrawalsV1',JSON.stringify(vault));
 window.scheduleLocalAutoBackup?.('vault-remote-merge');
 document.dispatchEvent(new CustomEvent('cash-vault-changed',{detail:{reason:'vault-remote-merge'}}));
 renderVault();
}
function markSynced(sessionId,sessionRevision,withdrawalRevisions=[]){
 const session=vault.sessions.find(s=>s.id===sessionId);if(!session)return;
 if(session.revision===sessionRevision)session.syncState='synced';
 const map=new Map(withdrawalRevisions);
 session.withdrawals.forEach(w=>{if(map.get(w.id)===w.revision)w.syncState='synced'});
 vault=cleanVault(vault);
 S.setItem('vaultWithdrawalsV1',JSON.stringify(vault));
 renderVault();
}
window.CashVault={
 render:renderVault,
 totals:()=>totals(currentSession(false)),
 data:()=>cleanVault(vault),
 movements,
 mergeRemote,
 markSynced,
 action:movementAction,
 whatsappMessage:movementId=>whatsappMessage(findContext(movementId)),
 backupExtra:()=>({vaultWithdrawals:cleanVault(vault)}),
 restoreExtra:(x,mode='replace')=>{
  if(!x?.vaultWithdrawals)return;
  if(mode==='merge')mergeVault(x.vaultWithdrawals);
  else{vault=cleanVault(x.vaultWithdrawals);draft=null;persist('vault-import-replace');renderVault()}
 }
};
document.addEventListener('DOMContentLoaded',()=>setTimeout(inject,0));
if(document.readyState!=='loading')setTimeout(inject,0);
})();
