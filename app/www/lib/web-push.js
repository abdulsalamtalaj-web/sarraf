export function setupPush(){
 const box=document.getElementById('pushArea'),input=document.getElementById('pushEnable'),hint=document.getElementById('pushNote');
 if(!window.PushManager||!window.Notification||!navigator.serviceWorker)return;
 const note='التنبيه عند تحديث سعر الدولار. قد يتأخر الفحص في النسخة الخاصة. يتم حفظ اشتراك هذا المتصفح فقط حتى الإلغاء.';
 const urgent=document.getElementById('urgent44');
 const send=(sub,on)=>fetch('/push',{method:on?'POST':'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({...sub.toJSON(),urgent:urgent.checked}),redirect:'error'});
 urgent.addEventListener('change',async()=>{
   if(!input.checked||!registration)return;
   try{
     const sub=await registration.pushManager.getSubscription();
     if(!sub||!(await send(sub,true)).ok)throw Error();
     hint.textContent=note;
   }catch{hint.textContent='تعذّر تحديث تنبيهات الخلفية. أعد تفعيل الاشتراك.'}
 });
 let vapid,registration;
 fetch('/push',{cache:'no-store'}).then(r=>r.json()).then(async d=>{
   if(!d.key)return;
   vapid=Uint8Array.from(atob(d.key.replace(/-/g,'+').replace(/_/g,'/').padEnd(88,'=')),c=>c.charCodeAt(0));
   registration=await navigator.serviceWorker.ready;
   input.checked=!!await registration.pushManager.getSubscription();
   box.hidden=false;hint.textContent=note;
 }).catch(()=>{});
 input.onchange=async()=>{
  const on=input.checked;input.disabled=true;
  let sub;
  try{
   if(on&&await Notification.requestPermission()!=='granted')throw Error();
   sub=on?await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:vapid}):await registration.pushManager.getSubscription();
   if(sub){
     const res=await send(sub,on);
     if(!res.ok)throw Error();
     if(!on)await sub.unsubscribe();
   }
   hint.textContent=on?note:'أُلغي اشتراك هذا الجهاز.';
  }catch{
   if(on&&sub)await sub.unsubscribe().catch(()=>{});
   input.checked=!!await registration.pushManager.getSubscription().catch(()=>null);
   hint.textContent='تعذّر تغيير الاشتراك. تحقّق من إذن الإشعارات والاتصال.';
  }finally{input.disabled=false}
 };
}
