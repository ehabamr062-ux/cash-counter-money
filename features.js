(() => {
'use strict';
const S=window.AppStorage; if(!S)return;
const $=id=>document.getElementById(id), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const parse=(k,f)=>{try{const v=JSON.parse(S.getItem(k)||'');return v??f}catch{return f}};
const fmt=v=>Number(v||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const normalize=v=>String(v??'').toLowerCase().replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[إأآا]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/[ً-ٟ]/g,'').replace(/[,٬]/g,'').trim();
let profiles=parse('cashProfilesV1',[]);
if(!Array.isArray(profiles)||!profiles.length)profiles=[{id:'default',name:S.getItem('storeName')||'العهدة الرئيسية',storeName:S.getItem('storeName')||'',storePhone:S.getItem('storePhone')||'',storeAddress:S.getItem('storeAddress')||'',storeTax:S.getItem('storeTax')||''}];
let activeId=S.getItem('activeCashProfileId')||'default'; if(!profiles.some(p=>p.id===activeId))activeId=profiles[0].id;
const active=()=>profiles.find(p=>p.id===activeId)||profiles[0];
const saveProfiles=()=>{S.setItem('cashProfilesV1',JSON.stringify(profiles));S.setItem('activeCashProfileId',activeId)};
const history=()=>window.CashIndexes?window.CashIndexes.getHistory():(()=>{const h=parse('cashCalculatorHistory',[]);return Array.isArray(h)?h:[]})();
const recordProfile=r=>r.profileId||'default';
const diffOf=r=>Number(r.systemTotal)>0?Number(r.total||0)-Number(r.systemTotal):null;
const statusOf=d=>d===null?'none':Math.abs(d)<0.01?'match':d>0?'surplus':'deficit';
const statusText=d=>({none:'بدون عهدة',match:'مطابق ✅',surplus:'زيادة 🟢',deficit:'عجز 🔴'})[statusOf(d)];
function searchText(r){return normalize([r.timestamp,r.simpleDate,r.receiptNumber,r.total,r.note,r.recordType,r.type,r.person,r.reason,r.status,r.statusLabel,r.profileName,r.storeName,r.currency,r.systemTotal,diffOf(r),statusText(diffOf(r)),Object.entries(r.details||{}).flat().join(' ')].join(' '))}
function matchesRecord(r,term){if(recordProfile(r)!==activeId)return false;if(!term)return true;const hay=window.CashIndexes?window.CashIndexes.searchText(r,searchText):searchText(r);return normalize(term).split(/\s+/).filter(Boolean).every(t=>hay.includes(t))}
function snapshotProfile(p){p.inputs={...parse('cashCalculatorInputs',{})};document.querySelectorAll('.cash-input').forEach(i=>p.inputs[i.dataset.value]=i.value);p.inputs.vodafone=$('vodafone-cash')?.value||'';p.inputs.instapay=$('instapay')?.value||'';p.systemTotal=S.getItem('systemTotal')||'';p.storeName=S.getItem('storeName')||'';p.storePhone=S.getItem('storePhone')||'';p.storeAddress=S.getItem('storeAddress')||'';p.storeTax=S.getItem('storeTax')||''}
function applyProfile(p){S.setItem('cashCalculatorInputs',JSON.stringify(p.inputs||{}));if(p.systemTotal)S.setItem('systemTotal',p.systemTotal);else S.removeItem('systemTotal');[['storeName',p.storeName],['storePhone',p.storePhone],['storeAddress',p.storeAddress],['storeTax',p.storeTax]].forEach(([k,v])=>v?S.setItem(k,v):S.removeItem(k));document.querySelectorAll('.cash-input').forEach(i=>i.value=(p.inputs||{})[i.dataset.value]||'');if($('vodafone-cash'))$('vodafone-cash').value=(p.inputs||{}).vodafone||'';if($('instapay'))$('instapay').value=(p.inputs||{}).instapay||'';if($('quick-system-target'))$('quick-system-target').value=p.systemTotal||'';if($('system-total-input'))$('system-total-input').value=p.systemTotal||'';[['store-name-input',p.storeName],['store-phone-input',p.storePhone],['store-address-input',p.storeAddress],['store-tax-input',p.storeTax]].forEach(([id,v])=>{if($(id))$(id).value=v||''});document.querySelector('.cash-input')?.dispatchEvent(new Event('input',{bubbles:true}));document.dispatchEvent(new CustomEvent('cash-profile-changed'))}
async function switchProfile(id){if(id===activeId)return;snapshotProfile(active());activeId=id;saveProfiles();applyProfile(active());renderProfileBar();renderVarianceLog();$('show-all-btn')?.click();toast('تم التبديل إلى '+active().name)}
function toast(title){window.Swal?.fire({icon:'success',title,toast:true,position:'top-end',showConfirmButton:false,timer:1800})}
function renderProfileBar(){const sel=$('cash-profile-select');if(!sel)return;sel.innerHTML=profiles.map(p=>`<option value="${esc(p.id)}" ${p.id===activeId?'selected':''}>${esc(p.name)}</option>`).join('')}
async function addProfile(){const r=await Swal.fire({title:'عهدة / محل جديد',input:'text',inputLabel:'اسم العهدة أو المحل',inputPlaceholder:'مثال: فرع النزهة',showCancelButton:true,confirmButtonText:'إضافة',cancelButtonText:'إلغاء',inputValidator:v=>!v?.trim()&&'اكتب الاسم'});if(!r.isConfirmed)return;snapshotProfile(active());const p={id:'p'+Date.now(),name:r.value.trim().slice(0,60),inputs:{},systemTotal:'',storeName:r.value.trim()};profiles.push(p);activeId=p.id;saveProfiles();applyProfile(p);renderProfileBar();renderVarianceLog()}
async function editProfile(){const p=active();const r=await Swal.fire({title:'تعديل العهدة الحالية',input:'text',inputValue:p.name,showCancelButton:true,showDenyButton:p.id!=='default',confirmButtonText:'حفظ',denyButtonText:'حذف',cancelButtonText:'إلغاء'});if(r.isConfirmed&&r.value.trim()){p.name=r.value.trim().slice(0,60);saveProfiles();renderProfileBar()}else if(r.isDenied){if(window.CashIndexes?window.CashIndexes.query({profileId:p.id}).length:history().some(x=>recordProfile(x)===p.id)){Swal.fire('لا يمكن الحذف','العهدة دي فيها سجلات، فمش هنحذفها عشان البيانات ما تضيعش.','warning');return}profiles=profiles.filter(x=>x.id!==p.id);activeId='default';saveProfiles();applyProfile(active());renderProfileBar();renderVarianceLog();$('show-all-btn')?.click()}}
let lastAlert='';
function varianceAlert(actual,target){const box=$('variance-alert');if(!box)return;const threshold=Math.max(0,Number(S.getItem('varianceAlertThreshold')||0));if(!(target>0)){box.className='variance-alert';lastAlert='';return}const d=actual-target,st=statusOf(d);box.className='variance-alert show '+st;box.textContent=st==='match'?'✅ العهدة مطابقة تماماً':st==='surplus'?`🟢 تنبيه: زيادة بالدرج +${fmt(d)}`:`🔴 تنبيه: عجز بالدرج ${fmt(d)}`;const key=st+':'+Math.round(Math.abs(d)*100);if(Math.abs(d)>threshold&&key!==lastAlert){lastAlert=key;navigator.vibrate?.(st==='deficit'?[120,60,120]:60)}}
function filteredHistory(){const date=$('date-filter-input')?.value||'';const term=$('search-input')?.value.trim()||'';const rows=window.CashIndexes?window.CashIndexes.query({profileId:activeId,date:date||undefined}):history().filter(r=>recordProfile(r)===activeId&&(!date||r.simpleDate===date));return term?rows.filter(r=>matchesRecord(r,term)):rows}
function reportRows(rows){return rows.map(r=>{const d=diffOf(r);return{...r,diff:d,status:statusText(d),profile:r.profileName||active().name}})}
function download(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function exportExcel(){const rows=reportRows(filteredHistory());if(!rows.length)return Swal.fire('لا توجد سجلات','مفيش سجلات مطابقة للتصدير.','info');const head=['الإيصال','التاريخ','العهدة/المحل','العملة','الإجمالي','الأوراق','كاش','فودافون كاش','إنستا باي','العهدة المطلوبة','الفارق','الحالة','الملاحظة','الفئات'];const q=v=>`"${String(v??'').replace(/"/g,'""')}"`;const lines=[head.map(q).join(',')];rows.forEach(r=>lines.push([r.receiptNumber||'',r.simpleDate||r.timestamp||'',r.profile,r.currency||'',fmt(r.total),r.totalPapers||0,fmt(Number(r.total)-(Number(r.vodafone)||0)-(Number(r.instapay)||0)),fmt(r.vodafone),fmt(r.instapay),r.systemTotal?fmt(r.systemTotal):'',r.diff===null?'':fmt(r.diff),r.status,r.note||'',Object.entries(r.details||{}).map(([v,c])=>`${c}×${v}`).join(' | ')].map(q).join(',')));download(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}),`تقرير-${active().name}-${new Date().toISOString().slice(0,10)}.csv`);toast('تم تصدير Excel')}
function exportPdf(){const rows=reportRows(filteredHistory());if(!rows.length)return Swal.fire('لا توجد سجلات','مفيش سجلات مطابقة للتقرير.','info');const total=rows.reduce((s,r)=>s+Number(r.total||0),0),diff=rows.reduce((s,r)=>s+(r.diff||0),0);const w=window.open('','_blank');if(!w)return Swal.fire('تنبيه','اسمح بالنوافذ المنبثقة لفتح تقرير PDF.','warning');w.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>تقرير ${esc(active().name)}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#111}h1{text-align:center}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #bbb;padding:8px;text-align:center}th{background:#111827;color:#fff}.sum{display:flex;gap:12px;margin:16px 0}.sum div{flex:1;background:#f3f4f6;border-radius:12px;padding:12px;text-align:center}@media print{button{display:none}}</style></head><body><h1>تقرير ${esc(active().name)}</h1><p style="text-align:center">${new Date().toLocaleString('ar-EG')}</p><div class="sum"><div>السجلات<b>${rows.length}</b></div><div>الإجمالي<b>${fmt(total)}</b></div><div>صافي الفروقات<b>${fmt(diff)}</b></div></div><table><thead><tr><th>التاريخ</th><th>الإيصال</th><th>الإجمالي</th><th>المطلوب</th><th>الفارق</th><th>الحالة</th><th>ملاحظة</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.simpleDate||r.timestamp)}</td><td>${esc(r.receiptNumber||'')}</td><td>${fmt(r.total)}</td><td>${r.systemTotal?fmt(r.systemTotal):'-'}</td><td>${r.diff===null?'-':fmt(r.diff)}</td><td>${esc(r.status)}</td><td>${esc(r.note||'')}</td></tr>`).join('')}</tbody></table><button onclick="print()" style="margin:20px auto;display:block;padding:12px 24px">حفظ PDF / طباعة</button><script>setTimeout(()=>print(),400)<\/script></body></html>`);w.document.close()}
function whatsappReport(){const rows=reportRows(filteredHistory());if(!rows.length)return Swal.fire('لا توجد سجلات','مفيش سجلات مطابقة للمشاركة.','info');const total=rows.reduce((s,r)=>s+Number(r.total||0),0),def=rows.filter(r=>statusOf(r.diff)==='deficit').reduce((s,r)=>s+r.diff,0),sur=rows.filter(r=>statusOf(r.diff)==='surplus').reduce((s,r)=>s+r.diff,0);const msg=`📊 *تقرير ${active().name}*\n━━━━━━━━━━━━━━\n📅 ${new Date().toLocaleDateString('ar-EG')}\n🧾 عدد السجلات: ${rows.length}\n💵 الإجمالي: ${fmt(total)}\n🔴 إجمالي العجز: ${fmt(def)}\n🟢 إجمالي الزيادة: ${fmt(sur)}\n━━━━━━━━━━━━━━\n⚡ حاسبة النقدية الذكية`;window.open('https://api.whatsapp.com/send?text='+encodeURIComponent(msg),'_blank')}
function renderVarianceLog(){const box=$('variance-log-list');if(!box)return;const variance=window.CashIndexes?window.CashIndexes.variance(activeId):null;const rows=variance?variance.rows:history().filter(r=>recordProfile(r)===activeId&&diffOf(r)!==null);$('variance-deficit-total').textContent=fmt(variance?variance.deficit:rows.filter(r=>statusOf(diffOf(r))==='deficit').reduce((s,r)=>s+diffOf(r),0));$('variance-surplus-total').textContent=fmt(variance?variance.surplus:rows.filter(r=>statusOf(diffOf(r))==='surplus').reduce((s,r)=>s+diffOf(r),0));$('variance-match-count').textContent=variance?variance.match:rows.filter(r=>statusOf(diffOf(r))==='match').length;box.innerHTML=rows.slice(0,50).map(r=>{const d=diffOf(r);return`<div class="variance-item"><div><b>${esc(statusText(d))}</b><br><small>${esc(r.simpleDate||r.timestamp||'')} • ${esc(r.receiptNumber||'')}</small></div><b>${d>0?'+':''}${fmt(d)}</b></div>`}).join('')||'<p style="text-align:center;color:var(--text-muted)">لا توجد فروقات مسجلة بعد.</p>'}
// PIN: PBKDF2 + salt, never store plain PIN, no device biometric claim.
const b64=a=>btoa(String.fromCharCode(...new Uint8Array(a))), unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function pinHash(pin,salt){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);return b64(await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:120000,hash:'SHA-256'},key,256))}
async function setPin(pin){const salt=crypto.getRandomValues(new Uint8Array(16));S.setItem('quickPinHash',await pinHash(pin,salt));S.setItem('quickPinSalt',b64(salt));S.setItem('quickPinEnabled','true');S.removeItem('quickPinFails');S.removeItem('quickPinLockedUntil')}
async function verifyPin(pin){const salt=S.getItem('quickPinSalt'),hash=S.getItem('quickPinHash');return!!salt&&!!hash&&await pinHash(pin,unb64(salt))===hash}
function unlockPin(){return new Promise(resolve=>{let entered='';const ov=$('pin-overlay'),dots=$('pin-dots'),err=$('pin-error');ov.classList.add('show');const draw=()=>dots.textContent='●'.repeat(entered.length)||'○ ○ ○ ○';draw();const lockedUntil=Number(S.getItem('quickPinLockedUntil')||0);if(Date.now()<lockedUntil)err.textContent='محاولات كثيرة، استنى شوية وحاول تاني.';const handler=async e=>{const k=e.target.closest('[data-pin]')?.dataset.pin;if(!k)return;if(Date.now()<Number(S.getItem('quickPinLockedUntil')||0))return;if(k==='clear')entered='';else if(k==='del')entered=entered.slice(0,-1);else if(entered.length<8)entered+=k;draw();if(entered.length>=4&&await verifyPin(entered)){ov.removeEventListener('click',handler);ov.classList.remove('show');S.removeItem('quickPinFails');resolve(true)}else if(entered.length>=8){const fails=Number(S.getItem('quickPinFails')||0)+1;S.setItem('quickPinFails',String(fails));if(fails>=5)S.setItem('quickPinLockedUntil',String(Date.now()+Math.min(300000,30000*Math.pow(2,fails-5))));err.textContent='الرقم السري غير صحيح';entered='';draw();navigator.vibrate?.(150)}};ov.addEventListener('click',handler)})}
async function configurePin(){const r=await Swal.fire({title:'رقم سري سريع',html:'<p>4 إلى 8 أرقام. ده قفل سريع داخل التطبيق، مش بصمة جهاز.</p>',input:'password',inputAttributes:{inputmode:'numeric',maxlength:8,autocomplete:'new-password'},showCancelButton:true,confirmButtonText:'حفظ',cancelButtonText:'إلغاء',inputValidator:v=>!/^\d{4,8}$/.test(v||'')&&'اكتب من 4 إلى 8 أرقام'});if(r.isConfirmed){await setPin(r.value);syncFeatureSettings();toast('تم تفعيل الرقم السري')}}
// فلوس على جنب: عناصر متعددة لكل عملة، إضافة/تعديل/حذف/تثبيت، مبلغ مباشر أو فئات.
const asideDenominations={egp:[200,100,50,20,10,5,1,0.5,0.25],usd:[100,50,20,10,5,1,0.5,0.25,0.1,0.05],eur:[500,200,100,50,20,10,5,2,1,0.5,0.2,0.1,0.05,0.02,0.01]};
const asideCurrencyNames={egp:'جنيه',usd:'دولار',eur:'يورو'};
const asideId=()=> 'aside-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
function cleanAsideCounts(code,raw){const counts={};asideDenominations[code].forEach(v=>{const n=Math.max(0,Math.floor(Number(raw?.[String(v)])||0));if(n)counts[String(v)]=n});return counts}
function cleanAsideItem(code,x){if(!x||typeof x!=='object')return null;return{id:String(x.id||asideId()).slice(0,60),title:String(x.title||x.note||'فلوس على جنب').trim().slice(0,80)||'فلوس على جنب',mode:x.mode==='categories'?'categories':'direct',directAmount:Math.max(0,Number(x.directAmount)||0),counts:cleanAsideCounts(code,x.counts),note:String(x.note||'').slice(0,120),pinned:x.pinned===true,createdAt:String(x.createdAt||x.updatedAt||new Date().toISOString()).slice(0,40),updatedAt:String(x.updatedAt||x.createdAt||'').slice(0,40)}}
function cleanAsideMoney(raw,legacy){
 const out={};
 ['egp','usd','eur'].forEach(code=>{
  let items=[];
  if(Array.isArray(raw?.[code]?.items))items=raw[code].items.map(x=>cleanAsideItem(code,x)).filter(Boolean).slice(0,200);
  else if(Array.isArray(raw?.[code]))items=raw[code].map(x=>cleanAsideItem(code,x)).filter(Boolean).slice(0,200);
  else{
   const old=legacy?.[code]||raw?.[code];
   if(old&&typeof old==='object'){
    const item=cleanAsideItem(code,{...old,title:old.note||'فلوس على جنب',pinned:true});
    if(item&&(item.directAmount>0||Object.keys(item.counts).length||item.note))items=[item];
   }
  }
  let pinnedSeen=false;
  items.forEach(item=>{if(item.pinned&&pinnedSeen)item.pinned=false;else if(item.pinned)pinnedSeen=true});
  out[code]={items};
 });
 return out;
}
let asideMoney=cleanAsideMoney(parse('asideMoneyV2',null),parse('asideMoneyV1',{}));
let asideDraft=null;
const asideCurrency=()=>['egp','usd','eur'].includes(S.getItem('selectedCurrency'))?S.getItem('selectedCurrency'):'egp';
const asideItems=(code=asideCurrency())=>asideMoney[code].items;
const sortedAsideItems=(code=asideCurrency())=>[...asideItems(code)].sort((a,b)=>(Number(b.pinned)-Number(a.pinned))||String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))||String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
function asideTotals(entry,code=asideCurrency()){if(!entry)return{total:0,papers:null};if(entry.mode==='direct')return{total:Math.max(0,Number(entry.directAmount)||0),papers:null};let piasters=0,papers=0;asideDenominations[code].forEach(v=>{const count=Math.max(0,Math.floor(Number(entry.counts?.[String(v)])||0));piasters+=Math.round(v*100)*count;papers+=count});return{total:piasters/100,papers}}
function asideGrandTotal(code=asideCurrency()){return asideItems(code).reduce((sum,item)=>sum+asideTotals(item,code).total,0)}
function legacyAsideMirror(){const out={};['egp','usd','eur'].forEach(code=>{const items=sortedAsideItems(code);out[code]={mode:'direct',directAmount:asideGrandTotal(code),counts:{},note:items[0]?.title||'',updatedAt:items[0]?.updatedAt||''}});return out}
function persistAsideMoney(){asideMoney=cleanAsideMoney(asideMoney);S.setItem('asideMoneyV2',JSON.stringify(asideMoney));S.setItem('asideMoneyV1',JSON.stringify(legacyAsideMirror()));window.scheduleLocalAutoBackup?.('aside-money')}
function readAsideDraft(){if(!asideDraft)return null;asideDraft.title=($('aside-title')?.value||'').trim().slice(0,80);asideDraft.directAmount=Math.max(0,Number($('aside-direct-amount')?.value)||0);asideDraft.note=($('aside-note')?.value||'').slice(0,120);asideDraft.counts={};document.querySelectorAll('[data-aside-value]').forEach(input=>{const count=Math.max(0,Math.floor(Number(input.value)||0));if(count)asideDraft.counts[input.dataset.asideValue]=count});return asideDraft}
function updateAsideEditorTotal(){if(!asideDraft)return;readAsideDraft();const code=asideCurrency(),result=asideTotals(asideDraft,code);if($('aside-editor-total'))$('aside-editor-total').textContent=`${fmt(result.total)} ${asideCurrencyNames[code]}`;if($('aside-papers'))$('aside-papers').textContent=result.papers===null?'':'عدد الأوراق والقطع: '+result.papers;document.querySelectorAll('[data-aside-row-total]').forEach(el=>{const value=Number(el.dataset.asideRowTotal),count=Math.max(0,Math.floor(Number(asideDraft.counts[String(value)])||0));el.textContent=fmt(value*count)})}
function renderAsideEditor(){
 const editor=$('aside-editor');if(!editor)return;
 editor.hidden=!asideDraft;
 if(!asideDraft)return;
 const code=asideCurrency(),isNew=!asideItems(code).some(x=>x.id===asideDraft.id);
 if($('aside-editor-title'))$('aside-editor-title').textContent=isNew?'إضافة فلوس على جنب':'تعديل: '+(asideDraft.title||'فلوس على جنب');
 if($('aside-title'))$('aside-title').value=asideDraft.title||'';
 $('aside-mode-direct')?.classList.toggle('active',asideDraft.mode==='direct');
 $('aside-mode-categories')?.classList.toggle('active',asideDraft.mode==='categories');
 if($('aside-direct-panel'))$('aside-direct-panel').hidden=asideDraft.mode!=='direct';
 if($('aside-categories-panel'))$('aside-categories-panel').hidden=asideDraft.mode!=='categories';
 if($('aside-direct-amount'))$('aside-direct-amount').value=asideDraft.directAmount||'';
 if($('aside-direct-currency'))$('aside-direct-currency').textContent=asideCurrencyNames[code];
 if($('aside-note'))$('aside-note').value=asideDraft.note||'';
 const list=$('aside-denominations');
 if(list)list.innerHTML=asideDenominations[code].map(value=>`<div class="aside-denomination-row"><div class="aside-denomination-value">${code==='egp'?`<img class="aside-denomination-photo${value<5?' coin':''}" src="assets/denominations/${value}.svg" alt="فئة ${value} جنيه" loading="lazy" decoding="async">`:''}${value}<small>${asideCurrencyNames[code]}</small></div><label><span>العدد</span><input type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${asideDraft.counts[String(value)]||''}" data-aside-value="${value}" aria-label="عدد فئة ${value}"></label><strong data-aside-row-total="${value}">0.00</strong></div>`).join('');
 updateAsideEditorTotal();
}
function renderAsideMoney(){
 const card=$('aside-money-card');if(!card)return;
 const code=asideCurrency(),items=sortedAsideItems(code),total=asideGrandTotal(code);
 if($('aside-total'))$('aside-total').textContent=`${fmt(total)} ${asideCurrencyNames[code]}`;
 if($('aside-count'))$('aside-count').textContent=items.length?items.length+(items.length===1?' عنصر محفوظ':' عناصر محفوظة'):'لسه ما فيش فلوس على جنب';
 const list=$('aside-list');
 if(list)list.innerHTML=items.length?items.map(item=>{const result=asideTotals(item,code);return`<article class="aside-item${item.pinned?' pinned':''}" data-aside-id="${esc(item.id)}">
   <div class="aside-item-main"><div class="aside-item-title">${item.pinned?'<span class="aside-pin-badge">📌 مثبتة فوق</span>':''}<strong>${esc(item.title)}</strong></div>
   ${item.note&&item.note!==item.title?`<p>${esc(item.note)}</p>`:''}
   <small>${item.mode==='categories'?'بالفئات'+(result.papers!==null?' • '+result.papers+' ورقة/قطعة':''):'مبلغ مباشر'}${item.updatedAt?' • '+esc(new Date(item.updatedAt).toLocaleDateString('ar-EG')):''}</small></div>
   <div class="aside-item-amount">${fmt(result.total)}<small>${asideCurrencyNames[code]}</small></div>
   <div class="aside-item-actions">
    <button type="button" data-aside-action="pin" aria-label="${item.pinned?'إلغاء تثبيت':'تثبيت'} ${esc(item.title)}">${item.pinned?'📌 مثبتة':'📌 تثبيت'}</button>
    <button type="button" data-aside-action="edit">✎ تعديل</button>
    <button type="button" class="danger" data-aside-action="delete">🗑 حذف</button>
   </div></article>`}).join(''):'<div class="aside-empty">دوس «إضافة» واكتب أول فلوس على جنب.</div>';
 const latest=items.map(x=>x.updatedAt).filter(Boolean).sort().pop();
 if($('aside-saved-at'))$('aside-saved-at').textContent=latest?'آخر حفظ: '+new Date(latest).toLocaleString('ar-EG'):'';
 renderAsideEditor();
}
function openAsideEditor(item){
 const code=asideCurrency(),now=new Date().toISOString();
 asideDraft=item?JSON.parse(JSON.stringify(item)):{id:asideId(),title:'',mode:'direct',directAmount:0,counts:{},note:'',pinned:asideItems(code).length===0,createdAt:now,updatedAt:now};
 renderAsideMoney();
 setTimeout(()=>{$('aside-editor')?.scrollIntoView({behavior:'smooth',block:'start'});$('aside-title')?.focus({preventScroll:true})},30);
}
function saveAsideMoney(){
 if(!asideDraft)return;
 readAsideDraft();
 const code=asideCurrency(),result=asideTotals(asideDraft,code);
 if(result.total<=0){toast('اكتب مبلغ أكبر من صفر');$('aside-direct-amount')?.focus();return}
 asideDraft.title=asideDraft.title||'فلوس على جنب';
 asideDraft.updatedAt=new Date().toISOString();
 const items=asideItems(code),index=items.findIndex(x=>x.id===asideDraft.id);
 if(asideDraft.pinned)items.forEach(x=>{if(x.id!==asideDraft.id)x.pinned=false});
 if(index>=0)items[index]=cleanAsideItem(code,asideDraft);else items.unshift(cleanAsideItem(code,asideDraft));
 asideDraft=null;persistAsideMoney();renderAsideMoney();window.playSound?.('save');toast('تم حفظ الفلوس على جنب');
 window.scrollTo({top:0,behavior:'smooth'});
}
async function deleteAsideItem(id){
 const code=asideCurrency(),item=asideItems(code).find(x=>x.id===id);if(!item)return;
 const ok=window.Swal?(await Swal.fire({title:'حذف «'+item.title+'»؟',text:'هيتمسح العنصر ده بس، وباقي الفلوس على جنب هتفضل زي ما هي.',icon:'warning',showCancelButton:true,confirmButtonText:'حذف',cancelButtonText:'إلغاء'})).isConfirmed:confirm('حذف '+item.title+'؟');
 if(!ok)return;
 asideMoney[code].items=asideItems(code).filter(x=>x.id!==id);
 if(asideDraft?.id===id)asideDraft=null;
 persistAsideMoney();renderAsideMoney();toast('تم حذف العنصر');
}
function toggleAsidePin(id){
 const code=asideCurrency(),item=asideItems(code).find(x=>x.id===id);if(!item)return;
 const willPin=!item.pinned;
 asideItems(code).forEach(x=>x.pinned=false);
 item.pinned=willPin;item.updatedAt=new Date().toISOString();
 persistAsideMoney();renderAsideMoney();toast(willPin?'اتثبتت فوق':'اتلغى التثبيت');
 window.scrollTo({top:0,behavior:'smooth'});
}
function setupAsideMoney(){
 const card=$('aside-money-card');if(!card||card.dataset.ready)return;card.dataset.ready='1';
 persistAsideMoney();
 $('aside-add-btn')?.addEventListener('click',()=>openAsideEditor(null));
 $('aside-mode-direct')?.addEventListener('click',()=>{if(asideDraft){readAsideDraft();asideDraft.mode='direct';renderAsideEditor()}});
 $('aside-mode-categories')?.addEventListener('click',()=>{if(asideDraft){readAsideDraft();asideDraft.mode='categories';renderAsideEditor()}});
 card.addEventListener('input',e=>{if(asideDraft&&e.target.matches('#aside-title,#aside-direct-amount,#aside-note,[data-aside-value]'))updateAsideEditorTotal()});
 $('aside-save-btn')?.addEventListener('click',saveAsideMoney);
 $('aside-cancel-btn')?.addEventListener('click',()=>{asideDraft=null;renderAsideMoney()});
 $('aside-list')?.addEventListener('click',e=>{
  const btn=e.target.closest('[data-aside-action]');if(!btn)return;
  const id=btn.closest('[data-aside-id]')?.dataset.asideId,item=asideItems().find(x=>x.id===id);if(!item)return;
  if(btn.dataset.asideAction==='edit')openAsideEditor(item);
  else if(btn.dataset.asideAction==='delete')deleteAsideItem(id);
  else if(btn.dataset.asideAction==='pin')toggleAsidePin(id);
 });
 $('currency-select')?.addEventListener('change',()=>setTimeout(()=>{asideDraft=null;renderAsideMoney()},0));
 renderAsideMoney();
}
function inject(){setupAsideMoney();const welcome=$('welcome-msg');if(welcome&&!$('cash-profile-bar')){welcome.insertAdjacentHTML('afterend',`<div id="cash-profile-bar" class="profile-bar"><label for="cash-profile-select">🏪 العهدة / المحل الحالي</label><select id="cash-profile-select"></select><button class="profile-icon-btn" id="add-profile-btn" title="إضافة عهدة">＋</button><button class="profile-icon-btn" id="edit-profile-btn" title="تعديل العهدة">✎</button></div><div id="variance-alert" class="variance-alert" role="alert"></div>`);renderProfileBar();$('cash-profile-select').onchange=e=>switchProfile(e.target.value);$('add-profile-btn').onclick=addProfile;$('edit-profile-btn').onclick=editProfile}
const hist=$('history-card');if(hist&&!$('feature-report-card'))hist.insertAdjacentHTML('beforeend',`<div id="feature-report-card" class="feature-card"><h3>📊 تقارير سريعة</h3><div class="feature-grid"><button class="feature-btn" id="feature-excel-btn"><i class="fas fa-file-excel"></i>Excel</button><button class="feature-btn" id="feature-pdf-btn"><i class="fas fa-file-pdf"></i>PDF</button><button class="feature-btn" id="feature-whatsapp-btn"><i class="fab fa-whatsapp"></i>واتساب</button><button class="feature-btn" id="feature-variance-btn"><i class="fas fa-balance-scale"></i>سجل الفروقات</button></div></div>`),$('feature-excel-btn').onclick=exportExcel,$('feature-pdf-btn').onclick=exportPdf,$('feature-whatsapp-btn').onclick=whatsappReport,$('feature-variance-btn').onclick=()=>{document.querySelector("[onclick*=\"'stats'\"]")?.click();setTimeout(()=>$('variance-log')?.scrollIntoView({behavior:'smooth'}),150)};
const stats=$('stats-card');if(stats&&!$('variance-log'))stats.insertAdjacentHTML('beforeend',`<section id="variance-log" class="variance-log"><h3>⚖️ سجل فروقات العهدة</h3><div class="variance-summary"><div>العجز<b id="variance-deficit-total">0.00</b></div><div>الزيادة<b id="variance-surplus-total">0.00</b></div><div>مطابق<b id="variance-match-count">0</b></div></div><div id="variance-log-list" class="variance-list"></div></section>`);
const sec=$('tab-security');if(sec&&!$('quick-pin-card'))sec.insertAdjacentHTML('beforeend',`<details id="quick-pin-card" class="neu-card settings-accordion" open><summary class="neu-card-title"><span class="title-wrap"><i class="fas fa-lock"></i><span>رقم سري سريع</span></span><i class="fas fa-chevron-down accordion-arrow"></i></summary><div class="accordion-content"><p>قفل سريع بلوحة أرقام كبيرة. الرقم لا يُحفظ كنص صريح.</p><label style="display:flex;justify-content:space-between;align-items:center;padding:12px;background:var(--input-bg);border-radius:12px"><span>☑ تفعيل الرقم السري</span><input type="checkbox" id="quick-pin-enabled" style="width:22px;height:22px"></label><div class="feature-grid" style="margin-top:10px"><button class="feature-btn" id="set-quick-pin-btn">تعيين الرقم</button><button class="feature-btn" id="lock-now-btn">قفل الآن</button></div></div></details>`);
const gen=$('tab-general');if(gen&&!$('cashier-mode-card'))gen.insertAdjacentHTML('beforeend',`<details id="cashier-mode-card" class="neu-card settings-accordion" open><summary class="neu-card-title"><span class="title-wrap"><i class="fas fa-calculator"></i><span>وضع الكاشير السريع</span></span><i class="fas fa-chevron-down accordion-arrow"></i></summary><div class="accordion-content"><label style="display:flex;justify-content:space-between;align-items:center;padding:12px;background:var(--input-bg);border-radius:12px"><span>☑ أزرار وخانات كبيرة</span><input type="checkbox" id="cashier-mode-toggle" style="width:22px;height:22px"></label><label style="display:block;margin-top:12px">حد تنبيه الفارق<input type="number" id="variance-threshold" min="0" step="0.01" placeholder="0" style="width:100%;margin-top:6px"></label></div></details>`);
if(!$('pin-overlay'))document.body.insertAdjacentHTML('beforeend',`<div id="pin-overlay" class="pin-overlay" role="dialog" aria-label="الرقم السري"><div class="pin-card"><h2>🔒 الرقم السري</h2><div id="pin-dots" class="pin-dots"></div><div id="pin-error" class="pin-error"></div><div class="pin-pad">${[1,2,3,4,5,6,7,8,9].map(n=>`<button class="pin-key" data-pin="${n}">${n}</button>`).join('')}<button class="pin-key" data-pin="clear">مسح</button><button class="pin-key" data-pin="0">0</button><button class="pin-key" data-pin="del">⌫</button></div></div></div>`);
$('set-quick-pin-btn')?.addEventListener('click',configurePin);$('quick-pin-enabled')?.addEventListener('change',async e=>{if(e.target.checked&&!S.getItem('quickPinHash'))await configurePin();else S.setItem('quickPinEnabled',e.target.checked?'true':'false');syncFeatureSettings()});$('lock-now-btn')?.addEventListener('click',async()=>{if(S.getItem('quickPinEnabled')==='true'){window._isAppUnlocked=false;await unlockPin();window._isAppUnlocked=true}else Swal.fire('فعّل الرقم السري الأول','','info')});$('cashier-mode-toggle')?.addEventListener('change',e=>{document.body.classList.toggle('cashier-mode',e.target.checked);S.setItem('cashierMode',e.target.checked?'true':'false')});$('variance-threshold')?.addEventListener('change',e=>S.setItem('varianceAlertThreshold',String(Math.max(0,Number(e.target.value)||0))));syncFeatureSettings();renderVarianceLog()}
function syncFeatureSettings(){if($('quick-pin-enabled'))$('quick-pin-enabled').checked=S.getItem('quickPinEnabled')==='true';if($('cashier-mode-toggle'))$('cashier-mode-toggle').checked=S.getItem('cashierMode')==='true';document.body.classList.toggle('cashier-mode',S.getItem('cashierMode')==='true');if($('variance-threshold'))$('variance-threshold').value=S.getItem('varianceAlertThreshold')||''}
window.CashFeatures={activeProfile:active,matchesRecord,varianceAlert,renderVarianceLog,renderAsideMoney,pinEnabled:()=>S.getItem('quickPinEnabled')==='true'&&!!S.getItem('quickPinHash'),unlockPin,recordMeta:()=>({profileId:activeId,profileName:active().name,storeName:S.getItem('storeName')||active().name}),backupExtra:()=>({profiles,activeProfileId:activeId,cashierMode:S.getItem('cashierMode')||'false',varianceAlertThreshold:S.getItem('varianceAlertThreshold')||'0',asideMoney:legacyAsideMirror(),asideMoneyItems:cleanAsideMoney(asideMoney)}),restoreExtra:x=>{if(Array.isArray(x?.profiles)&&x.profiles.length){profiles=x.profiles.slice(0,50).map(p=>({id:String(p.id||'default').slice(0,40),name:String(p.name||'عهدة').slice(0,60),inputs:p.inputs&&typeof p.inputs==='object'?p.inputs:{},systemTotal:String(p.systemTotal||''),storeName:String(p.storeName||'').slice(0,100),storePhone:String(p.storePhone||'').slice(0,40),storeAddress:String(p.storeAddress||'').slice(0,200),storeTax:String(p.storeTax||'').slice(0,60)}));activeId=profiles.some(p=>p.id===x.activeProfileId)?x.activeProfileId:profiles[0].id;saveProfiles();renderProfileBar()}if(x?.cashierMode)S.setItem('cashierMode',x.cashierMode==='true'?'true':'false');if(x?.varianceAlertThreshold!=null)S.setItem('varianceAlertThreshold',String(Math.max(0,Number(x.varianceAlertThreshold)||0)));if(x?.asideMoneyItems&&typeof x.asideMoneyItems==='object'){asideMoney=cleanAsideMoney(x.asideMoneyItems);asideDraft=null;persistAsideMoney();renderAsideMoney()}else if(x?.asideMoney&&typeof x.asideMoney==='object'){asideMoney=cleanAsideMoney(null,x.asideMoney);asideDraft=null;persistAsideMoney();renderAsideMoney()}syncFeatureSettings();renderVarianceLog()}};
window.exportHistoryToExcel=exportExcel;
document.addEventListener('DOMContentLoaded',()=>setTimeout(inject,0));
if(document.readyState!=='loading')setTimeout(inject,0);
})();
