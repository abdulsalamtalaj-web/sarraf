import {assets,bids,costCurrency,evaluate,movement,salePrice,validPosition} from './portfolio.js';
import {entry,bindAmounts,exact} from './amount-choice.js';
import {recordSale,realized,valuationWarning} from './trades.js';
import {backup,restore,vault,download} from './vault.js';
const KEY='sarraf.wallet.v1';
const $=id=>document.getElementById(id);
const num=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:d}):'—';
const signed=n=>(n>0?'+':'')+num(n);
const field=(id,v)=>{$(id).textContent=v};
const today=()=>new Date(Date.now()+10800000).toISOString().slice(0,10);
const currencyOptions={'1':'SYP','100':'SYP_OLD',USD:'USD',TRY:'TRY'};
const codes={SYP:'ل.س جديدة',SYP_OLD:'ل.س قديمة',USD:'USD',TRY:'TRY'};
const selectedCurrency=()=>currencyOptions[$('waUnit').value];
const money=(amount,code,d=2)=>num(amount,d)+' '+codes[code];
function resultLine(item){
 if(item.proceeds===null)return 'بانتظار سعر التحويل أو الشراء';
 const change=item.gain===0?'دون ربح أو خسارة':(item.gain>0?'ربح ':'خسارة ')+money(Math.abs(item.gain),item.currency)+' ('+num(Math.abs(item.percent))+'٪)';
 return money(item.proceeds,item.currency)+' • '+change;
}
function setBreakdown(parts){
 for(const id of ['waTotalCost','waGain']){
  const parent=$(id);
  parent.className='wa-breakdown';
  parent.replaceChildren();
  for(const item of parts){
   const line=document.createElement('span');
   if(id==='waTotalCost')line.textContent=money(item.cost,item.currency);
   else if(item.gain===null)line.textContent='بانتظار السعر · '+codes[item.currency];
   else{
     line.textContent=signed(item.gain)+' '+codes[item.currency]+' ('+signed(item.percent)+'%)';
     line.className=item.gain<0?'down':item.gain>0?'up':'';
   }
   line.dir=['USD','TRY'].includes(item.currency)?'ltr':'rtl';
   parent.append(line);
  }
 }
}
const cashLabels={
 USD:['عدد الدولارات','تكلفة الدولار عند الشراء'],
 TRY:['عدد الليرات التركية','تكلفة الليرة التركية الواحدة']
};
export function setupWallet(state,history,toast){
 const safe=vault();
 let rows=[],sales=[],storage=true,edit=null,selling=null,pending=false;
 function reset(){
   rows=[];sales=[];
   try{const book=safe.read();storage=true;if(book)({rows,sales}=book)}catch{storage=false}
 }
 reset();
 bindAmounts(['waQty','waCost','waSellQty','waSellPrice']);
 async function write(next,nextSales=sales){
   if(!storage||pending||safe.locked)return false;
   pending=true;
   try{
     await safe.persist({rows:next,sales:nextSales});
     if(safe.locked)return false;
     rows=next;sales=nextSales;return true;
   }catch{toast('تعذّر حفظ التغيير. تحقّق من مساحة الجهاز وأعد المحاولة.');return false}
   finally{pending=false}
 }
 function open(i=null){
  edit=i;
  const p=i===null?null:rows[i];
  $('walletForm').reset();
  const asset=$('waAsset');
  // Keep TRY holdings created in the last preview editable.
  asset.querySelector('option[value="TRY"]')?.remove();
  if(p?.asset==='TRY')asset.add(new Option(assets.TRY,'TRY'));
  asset.value=p?.asset||'USD';
  $('waUnit').value=p?Object.keys(currencyOptions).find(k=>currencyOptions[k]===costCurrency(p)):'1';
  $('waQty').value=exact(p?.qty);$('waCost').value=exact(p?.unit);
  $('waDate').max=today();$('waDate').value=p?.date||today();
  field('waTitle',p?'تعديل العملية':'احسب الربح والخسارة');
  field('waSave',p?'حفظ التعديل':'أضف إلى محفظتي');
  preview();$('waDialog').showModal();
 }
 function value(){
  const p={asset:$('waAsset').value,qty:entry($('waQty')),unit:entry($('waCost')),currency:selectedCurrency(),date:$('waDate').value};
  return validPosition(p)&&p.date&&p.date<=today()?p:null;
 }
 function preview(){
  const r=state.rates,prices=bids(r),asset=$('waAsset').value, currency=selectedCurrency(),p=value();
  const price=salePrice(asset,currency,prices,r?.usd_syp?.sell,r?.try_syp?.sell);
  const [quantity,cost]=cashLabels[asset]||['الوزن بالغرام','تكلفة الغرام مع الصياغة'];
  field('waQuantity',quantity);
  field('waUnitCost',cost);
  field('waBid',price===null?'سعر التقييم غير متاح':'قيمة الوحدة • '+money(price,currency,4));
  const item=p&&evaluate([p],prices,r?.usd_syp?.sell,r?.try_syp?.sell).breakdown[0];
  const warning=p?valuationWarning(r,[p],state.online):'';
  field('waResult',!item?'أدخل الكمية والتكلفة لحساب النتيجة قبل الحفظ.':item.proceeds===null?
   'يمكنك الحفظ الآن. التقييم بانتظار سعر الشراء أو التحويل.':(warning?warning+' • ':'')+'القيمة الآن '+resultLine(item));
 }
 function paint(){
  $('waContent').hidden=safe.locked;
  $('waLocked').hidden=!safe.locked;
  $('waUnlockPass').hidden=safe.mode!=='password';
  $('waUnlockPass').type='password';
  if(safe.locked)return;
  for(const id of ['waDevice','waPassword'])$(id).hidden=!!safe.mode||!storage;
  for(const id of ['waClose','waDisable'])$(id).hidden=!safe.mode;
  $('waExport').disabled=!storage;
  $('waDevice').hidden||=!(window.Capacitor?.Plugins?.WalletAuth||window.PublicKeyCredential&&navigator.credentials);

  const r=state.rates, prices=bids(r), v=evaluate(rows,prices,r?.usd_syp?.sell,r?.try_syp?.sell);
  field('waValue',!rows.length?'0':num(v?.value));
  field('waOld',v?.value?num(v.old)+' ل.س قديمة':'—');
  field('waUSD',v?.usd?num(v.usd)+' $':'—');
  setBreakdown(v?.breakdown||[]);
  const series=history();
  for(const d of [1,30]){
    const pct=movement(rows,prices,series,d);
    field('waD'+d,pct==null?'بانتظار سجل كافٍ':signed(pct)+'%');
  }
  const alert=valuationWarning(r,rows,state.online);
  $('waWarning').hidden=!alert;field('waWarning',alert);
  $('waSummary').hidden=!rows.length;
  $('waAdd').disabled=!storage;
  field('waMessage',!storage?'تعذّر فتح المحفظة المحفوظة. لم تُستبدل بياناتك.':!rows.length?'اختر المقتنيات وعملة التكلفة لحساب الربح والخسارة.':
    !v?.value?'التقييم الكامل بانتظار سعر شراء لكل مقتنياتك.':
    v.breakdown.some(g=>g.gain===null)?'بعض النتائج بانتظار سعر التحويل.':
    v.breakdown.length>1?'تظهر التكلفة والنتيجة لكل عملة على حدة.':'');
  const list=$('waList');list.replaceChildren();
  rows.forEach((p,i)=>{
    const item=evaluate([p],prices,r?.usd_syp?.sell,r?.try_syp?.sell).breakdown[0],el=document.createElement('article');el.className='card holding';
    const heading=document.createElement('h3');heading.textContent=num(p.qty,6)+' '+assets[p.asset];el.append(heading);
    const tag=document.createElement('p');tag.className='muted';tag.textContent=p.date+' · تكلفة الوحدة '+money(p.unit,costCurrency(p),6);el.append(tag);
    const amount=document.createElement('b');
    amount.textContent=resultLine(item);
    el.append(amount);
    const controls=document.createElement('div');controls.className='holding-actions';
    for(const label of ['بيع','تعديل','حذف']){
      const btn=document.createElement('button');btn.className='ghost press';btn.textContent=label;
      btn.onclick=async()=>{if(label==='بيع')return sale(i);if(label==='تعديل')return open(i);
        if(confirm('حذف '+heading.textContent+' من المحفظة؟')&&await write(rows.filter((_,j)=>j!==i)))paint()};
      controls.append(btn);
    }
    el.append(controls);list.append(el);
  });
  $('waSold').hidden=!sales.length;
  $('waReal').replaceChildren();$('waTrades').replaceChildren();
  for(const [c,v] of realized(sales)){
   const line=document.createElement('b');line.className=v>=0?'up':'down';line.dir='ltr';
   line.textContent=signed(v)+' '+codes[c];$('waReal').append(line);
  }
  field('waCount','سجل المبيعات · '+sales.length);
  for(const t of sales){
    const line=document.createElement('p');
    line.textContent=t.soldAt+' · '+num(t.qty,8)+' '+assets[t.asset]+' × '+money(t.soldUnit,t.currency,5)+' · '+signed((t.soldUnit-t.unit)*t.qty)+' '+codes[t.currency];
    $('waTrades').append(line);
  }
  if($('waDialog').open)preview();
 }
 $('waAdd').onclick=()=>open();

 $('waCancel').onclick=()=>$('waDialog').close();
 $('walletForm').oninput=preview;
 $('walletForm').onchange=preview;
 $('walletForm').onsubmit=async e=>{
  e.preventDefault();const p=value();
  if(!p){field('waResult','تحقق من الكمية والتكلفة والتاريخ. أدخل قيماً موجبة.');return;}
  const next=rows.slice();next[edit??rows.length]=p;
  if(await write(next)){$('waDialog').close();paint();toast('تم الحفظ على هذا الجهاز');}
  else field('waResult','تعذّر حفظ العملية على هذا الجهاز.');
 };
 function sale(index){
   selling=index;
   const p=rows[index];
   $('waSellForm').reset();
   field('waLeft','المتاح '+num(p.qty,8)+' '+assets[p.asset]);
   $('waSellQty').value=exact(p.qty);
   $('waSellDate').min=p.date;$('waSellDate').max=today();$('waSellDate').value=today();
   field('waSellUnit','صافي سعر بيع الوحدة • '+codes[costCurrency(p)]);
   field('waSoldPreview','أدخل السعر الفعلي بعد الرسوم، بنفس عملة التكلفة.');
   $('waSell').showModal();
 }
 function pendingSale(){
   return recordSale({rows,sales},selling,entry($('waSellQty')),entry($('waSellPrice')),$('waSellDate').value);
 }
 $('waSellForm').oninput=()=>{
   try{
    const b=pendingSale(),t=b.sales[0],gain=t.qty*(t.soldUnit-t.unit);
    field('waSoldPreview',(gain>=0?'ربح محقّق ':'خسارة محقّقة ')+money(Math.abs(gain),t.currency)+' · المتبقي '+num(rows[selling].qty-t.qty,8));
   }catch{field('waSoldPreview','تحقّق من السعر والكمية المتاحة وتاريخ البيع.')}
 };
 $('waSellForm').onsubmit=async e=>{
   e.preventDefault();try{
     const b=pendingSale();
     if(await write(b.rows,b.sales)){$('waSell').close();paint();toast('تم تسجيل البيع')}
   }catch{field('waSoldPreview','الكمية أو السعر أو التاريخ غير صالح')}
 };
 $('waNoSale').onclick=()=>$('waSell').close();
 function clear(){
   rows=[];sales=[];edit=null;selling=null;
   for(const dialog of ['waDialog','waSell','waSecret']){$(dialog).close();$(dialog).querySelector('form').reset()}
   for(const id of ['waList','waTrades','waReal','waTotalCost','waGain','waQty','waResult','waSoldPreview','waLeft','waCount','waSellUnit','waWarning','waBid','waValue','waOld','waUSD','waD1','waD30'])$(id).textContent='';
   $('waUnlockPass').value='';field('waUnlockStatus','');
 }
 function lock(){
   if(!safe.mode||safe.locked)return;
   safe.lock();clear();paint();
 }
 paint.lock=lock;
 document.addEventListener('visibilitychange',()=>{if(document.hidden)lock()});
 window.addEventListener('pagehide',lock);
 window.Capacitor?.Plugins?.App?.addListener('appStateChange',s=>{if(!s.isActive)lock()});
 $('waUnlock').onclick=async()=>{
   const pass=$('waUnlockPass').value;$('waUnlockPass').value='';
   try{
    const data=await safe.unlock(pass);if(document.hidden||$('view-wallet').hidden){safe.lock();return}
    ({rows,sales}=data);field('waUnlockStatus','');paint();
   }catch{field('waUnlockStatus','تعذّر فتح المحفظة. أعد المحاولة أو استعد نسخة مشفّرة.')}
 };
 $('waUnlockPass').onkeydown=e=>{if(e.key==='Enter')$('waUnlock').click()};
 $('waClose').onclick=lock;
 $('waDisable').onclick=async()=>{
   if(!confirm('إزالة القفل وحفظ المحفظة دون تشفير على هذا الجهاز؟'))return;
   try{await safe.persist({rows,sales},'disable');paint();toast('تم إلغاء القفل')}catch{toast('تعذّر إلغاء القفل')}
 };
 $('waDevice').onclick=async()=>{
   try{await safe.persist({rows,sales},'device');lock()}
   catch{field('waSecNote','البصمة غير متاحة أو أُلغيت العملية. يمكنك استخدام كلمة مرور للمحفظة.')}
 };
 let action='',file=null,epoch=0;
 function clearSecret(){epoch++;$('waSecretForm').reset();file=null}
 function dismiss(){clearSecret();$('waSecret').close()}
 async function remote(method='GET',data){
   const res=await fetch('/vault44',{method,cache:'no-store',redirect:'error',headers:{'X-Sarraf-Sync':'44','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
   if(!res.ok)throw Error(res.status===409?'changed':'request');
   return res.json();
 }
 async function sync(action,pass){
   const token=epoch;
   const active=()=>{if(token!==epoch||!$('waSecret').open||safe.locked||!storage||pending||document.hidden)throw Error('closed')};
   active();
   const {revision,box,stamp}=await remote();
   active();
   if(!box&&action!=='push'){field('waSecretResult','لا توجد نسخة محفوظة بالحساب.');return false}
   const old=box?await restore(JSON.stringify(box),pass):null;
   active();
   const label=old?old.rows.length+' عملية و'+old.sales.length+' مبيعات بتاريخ '+new Date(stamp).toLocaleString('ar-SY'):'';
   if(action==='push'){
     const next=JSON.parse(await backup({rows,sales},pass));active();
     if(old&&!confirm('استبدال نسخة الحساب التي فيها '+label+' ببيانات هذا الجهاز؟'))return false;
     await remote('PUT',{revision,box:next});field('result44','حُفظت النسخة المشفّرة بحسابك.');
   }else if(action==='drop'){
     if(!confirm('حذف نسخة الحساب التي فيها '+label+'؟ ستبقى محفظتك على هذا الجهاز.'))return false;
     await remote('DELETE',{revision});field('result44','حُذفت نسخة الحساب فقط.');
   }else{
     if(!confirm('استبدال محفظة الجهاز بنسخة الحساب التي فيها '+label+'؟ ستُحفظ نسخة رجوع مشفّرة على الجهاز إن كانت فيه عمليات.'))return false;
     if(rows.length||sales.length){
       const previous=await backup({rows,sales},pass);active();
       localStorage.setItem('sarraf.recovery44',previous);
     }
     active();await safe.persist(old,safe.mode?'keep':'password',pass);lock();toast('تمت الاستعادة وقفل المحفظة');
   }
   return true;
 }
 if(window.APP_CONFIG?.WEB_PREVIEW){
   $('syncSite44').hidden=false;
   for(const a of ['push','pull','drop'])$(a+'44').onclick=()=>secret(a);
   const btn=document.createElement('button');btn.textContent='رجوع لما قبل الجلب';
   btn.onclick=()=>{const saved=localStorage.getItem('sarraf.recovery44');if(!saved)return toast('لا توجد نسخة رجوع');file=new Blob([saved]);secret('restore')};
   $('syncSite44').append(btn);
 }
 $('share44').onclick=()=>secret('export');
 $('load44').onclick=()=>$('waImport').click();
 function secret(which){
   epoch++;action=which;$('waSecretForm').reset();$('waConfirmRow').hidden=['restore','pull','drop'].includes(which);
   field('waSecretResult','');field('waSecretTitle',({push:'رفع نسخة مشفّرة',pull:'جلب المحفظة',drop:'حذف نسخة الحساب',export:'نسخة مشفّرة',restore:'استعادة النسخة',password:'قفل المحفظة'})[action]);
   field('waSecretHelp',['restore','pull','drop'].includes(which)?'أدخل كلمة مرور النسخة لمراجعة التفاصيل قبل التأكيد.':'اختر 10 محارف على الأقل. احتفظ بها، لا يمكن استرجاعها.');
   $('waSecret').showModal();
 }
 $('waPassword').onclick=()=>secret('password');
 $('waExport').onclick=()=>secret('export');
 $('waAbort').onclick=dismiss;
 $('waSecret').onclose=()=>{if(!$('waSecret').open)clearSecret()};
 $('waSecret').oncancel=clearSecret;
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&$('waSecret').open)dismiss()});
 $('waImport').onclick=$('waRecover').onclick=()=>{$('waFile').value='';$('waFile').click()};
 $('waFile').onchange=()=>{
   const f=$('waFile').files[0];if(!f)return;
   if(f.size>3000000)return toast('ملف كبير');
   file=f;secret('restore');
 };
 $('waSecretForm').onsubmit=async e=>{
   e.preventDefault();const pass=$('waPass').value;
   if(!['restore','pull','drop'].includes(action)&&pass!==$('waConfirm').value){field('waSecretResult','كلمتا المرور غير متطابقتين');return}
   $('waProceed').disabled=true;
   try{
    if(['push','pull','drop'].includes(action)){if(!await sync(action,pass))return}
    else if(action==='export')await download(await backup({rows,sales},pass));
    else if(action==='password'){await safe.persist({rows,sales},'password',pass);lock()}
    else{
     const data=await restore(await file.text(),pass);
     if(!$('waSecret').open||!confirm('استبدال المحفظة الحالية بـ '+data.rows.length+' عملية و'+data.sales.length+' مبيعات؟ ستُقفل بكلمة مرور النسخة.'))return;
     await safe.persist(data,'recover',pass);storage=true;lock();
    }
    dismiss();paint();
   }catch(err){field('waSecretResult',err.message==='changed'?'تغيّرت النسخة على جهاز آخر. راجعها وأعد المحاولة.':'تعذّرت العملية. تحقّق من كلمة المرور والملف ومساحة الجهاز.')}
   finally{$('waProceed').disabled=false}
 };
 window.addEventListener('storage',e=>{
   if(e.key===KEY||!e.key){clear();reset();paint()}
 });
 return paint;
}
