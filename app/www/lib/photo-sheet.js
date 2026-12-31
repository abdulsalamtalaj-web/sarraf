import {readOriented as identifyPhoto} from './bulletin.js';
import {pixels} from './phone-photos.js';
const $=id=>document.getElementById(id);
const n=v=>v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const cell=(type,text)=>{
 const node=document.createElement(type);node.textContent=text;return node;
};
export function setupPhotoSheet(){
 const sheet=$('photoSheet'),file=$('photoPicker'),hint=$('photoHint'),results=$('photoResults'),preview=$('photoPreview');
 const intro='اختر نشرة الدولار أو الذهب من «الليرة اليوم» ويُفضّل أن يظهر فيها السعر بالليرة القديمة والجديدة.';
 let generation=0,previewURL=null;
 function reset(){
   generation++;results.hidden=true;$('photoBody').replaceChildren();
   preview.hidden=true;preview.removeAttribute('src');
   if(previewURL)URL.revokeObjectURL(previewURL);
   previewURL=null;file.value='';hint.textContent=intro;hint.dataset.state='';
   $('photoPick').disabled=false;$('photoPick').textContent='اختيار صورة';
 }
 $('photoOpen').onclick=()=>{reset();sheet.showModal()};
 $('photoCancel').onclick=()=>sheet.close();
 sheet.addEventListener('close',reset);
 window.addEventListener('pagehide',()=>{if(sheet.open)sheet.close();reset()});
 $('photoPick').onclick=async()=>{
   const cap=window.Capacitor;
   const native=cap?.getPlatform?.()==='ios'&&cap.Plugins?.BulletinPhoto;
   if(!native?.pick){file.click();return}
   const version=generation;
   $('photoPick').disabled=true;
   try{
     const result=await native.pick();
     if(version!==generation||!sheet.open||result.cancelled)return;
     const bytes=Uint8Array.from(atob(result.png),c=>c.charCodeAt(0));
     await processPhoto(new Blob([bytes],{type:'image/png'}));
   }catch{
     if(version===generation){hint.dataset.state='error';hint.textContent='تعذّر فتح الصورة من الألبوم. جرّب لقطة شاشة أصغر.'}
   }finally{if(version===generation)$('photoPick').disabled=false}
 };
 file.onchange=()=>processPhoto(file.files?.[0]);
 async function processPhoto(f){
   if(!f)return;
   reset();const request=generation;
   $('photoPick').disabled=true;hint.textContent='جارٍ قراءة النشرة على جهازك…';
   try{
     if(f.type&&!/^image\/(jpeg|png|webp|avif|heic|heif)$/i.test(f.type))throw Error('format');
     const pic=await pixels(f,true);
     if(request!==generation)return;
     const read=identifyPhoto(pic);
     if(!read)throw Error('layout');
     if(request!==generation)return;
     const usd=read.kind==='usd';
     for(const k of usd?['USD']:['24','21','18']){
       const pair=usd?read.found.usd_syp:read.found.gram[k];
       const row=document.createElement('tr');
       row.append(cell('th',usd?'الدولار':'عيار '+k),cell('td',n(pair.buy)),cell('td',n(pair.sell)));
       $('photoBody').appendChild(row);
     }
     hint.dataset.state='read';hint.textContent=usd?'نشرة الدولار':'أسعار غرام الذهب';
     previewURL=URL.createObjectURL(f);preview.src=previewURL;preview.hidden=false;results.hidden=false;
   }catch(e){
     if(request!==generation)return;
     hint.dataset.state='error';
     hint.textContent=e.message==='size'?'اختر صورة أصغر من 12 ميغابايت.':e.message==='format'?
       'تعذّر فتح الصورة. جرّب لقطة شاشة بصيغة PNG أو صورة JPEG.':
       'تعذّر التأكّد من الأرقام. جرّب الصورة الأصلية أو قصّ لقطة الشاشة حول نشرة واحدة كاملة.';
   }finally{
     if(request===generation){$('photoPick').disabled=false;$('photoPick').textContent='اختيار صورة أخرى'}
   }
 };
}
export function setupAppleInstall(){
 const apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1;
 const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
 if(!apple||window.Capacitor?.isNativePlatform?.())return;
 $('appleSteps').hidden=!!standalone;$('otherSteps').hidden=true;
 $('appleShortcut').hidden=!!standalone;
 $('appleShortcut').onclick=()=>{$('appleGuide').showModal()};
 $('appleDone').onclick=()=>$('appleGuide').close();
}
