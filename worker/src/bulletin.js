// Extract only the public, channel-owned photos. No arbitrary fetch targets.
export function liraPhotos(html) {
  if(typeof html!=='string'||html.length>2000000)return [];
  const list=[];
  for(const card of html.split('tgme_widget_message_wrap').slice(1)){
    const id=card.match(/data-post="syp2day\/(\d{1,10})"/i)?.[1];
    const time=card.match(/<time[^>]*datetime="([^"]+)"/i)?.[1];
    const src=card.match(/tgme_widget_message_photo_wrap[^>]*?background-image:\s*url\(['"]?(https:\/\/[a-z0-9-]+\.telesco\.pe\/[^'")\s<>]+)['"]?\)/i)?.[1]?.replace(/&amp;/g,'&');
    if(!src||!id||!Date.parse(time)||Date.parse(time)>Date.now()+300000||card.includes('tgme_widget_message_forwarded_from'))continue;
    const text=card.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1]||'';
    const kind=/الذهب|ذهب|gold|عيار/i.test(text)?'gold':/الدولار|الصرف|الليرة|صرف العملات|USD/i.test(text)?'usd':'other';
    list.push({id,time,src,kind});
  }
  return list.sort((a,b)=>Date.parse(b.time)-Date.parse(a.time)).slice(0,20);
}

import {readLira} from './reader.js';
// At most one additional unlabeled photo, only when newer than a known bulletin.
export function identifyPhoto(pic){
 const usd=readLira(pic,'usd'),gold=readLira(pic,'gold');
 if(!!usd===!!gold)return null;
 return usd?{kind:'usd',found:usd}:{kind:'gold',found:gold};
}
export async function readPhotos(html,fetchImage){
 const list=liraPhotos(html);
 const other=list.find(x=>x.kind==='other');
 const unknown=other&&['usd','gold'].some(k=>!list.some(x=>x.kind===k&&Date.parse(x.time)>=Date.parse(other.time)))?
   Promise.resolve().then(()=>fetchImage(other)).then(pic=>readOriented(pic)).catch(()=>null):null;
 const rows=await Promise.all(['usd','gold'].map(async kind=>{
  const item=list.find(x=>x.kind===kind);
  if(!item)return null;
  const {id,time}=item,meta={id,time,kind};
  try{
    const pic=await fetchImage(item);
    const found=readOriented(pic,kind);
    if(!found)return {...meta,fault:'layout',reason:'الصورة غير واضحة أو تغيّر تصميم النشرة'};
    return {...meta,result:{...found,post_time:time,post_id:'syp2day/'+id,image_id:id}};
  }catch{return {...meta,reason:'تَعذّر تحميل صورة النشرة'};}
 }));
 const inferred=await unknown;
 if(inferred){
   const {id,time}=other,{kind,found}=inferred;
   const idx=kind==='usd'?0:1;
   if(!rows[idx]||Date.parse(rows[idx].time)<Date.parse(time)){
     rows[idx]={id,kind,time,result:{...found,post_time:time,post_id:'syp2day/'+id,image_id:id}};
   }
 }
 return rows.filter(Boolean);
}

// Rotate actual pixels, never relax digit or cross-denomination checks.
export function quarterTurn({data,width:w,height:h}){
 const out=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const a=(y*w+x)*4,b=(x*h+h-1-y)*4;
   out[b]=data[a];out[b+1]=data[a+1];out[b+2]=data[a+2];out[b+3]=data[a+3];
 }
 return {data:out,width:h,height:w};
}
export function readOriented(pic,kind){
 const {width:w,height:h,data}=pic||{};
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||Math.max(w,h)>3400||w*h>4900000||data?.length!==w*h*4)return null;
 for(let i=0;i<4;i++){
   const found=kind?readLira(pic,kind):identifyPhoto(pic);
   if(found)return found;
   if(i<3)pic=quarterTurn(pic);
 }
 return null;
}
