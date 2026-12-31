import decode from 'jpeg-js/lib/decoder.js';
export async function fetchLiraJpeg({src}){
 const u=new URL(src);
 if(u.protocol!=='https:'||!/^[-a-z0-9]+\.telesco\.pe$/.test(u.hostname)||u.port||u.username||u.password)throw Error('photo');
 const ctl=new AbortController();
 const timer=setTimeout(()=>ctl.abort(),3800);
 try{
   const res=await fetch(src,{signal:ctl.signal,redirect:'manual'});
   if(!res.ok||!res.headers.get('content-type')?.startsWith('image/jpeg')||Number(res.headers.get('content-length'))>2000000)throw Error('mime');
   const bytes=await res.arrayBuffer();
   if(bytes.byteLength>2000000)throw Error('size');
   return decode(new Uint8Array(bytes),{useTArray:true,maxResolutionInMP:2.7,maxMemoryUsageInMB:48,tolerantDecoding:false});
 }finally{clearTimeout(timer);}
}

import {liraPhotos,readPhotos} from './bulletin.js';
// Cache only the small OCR result, never the JPEG. The price engine rechecks
// freshness, both sides and the independent sources on every market poll.
export function photoReader(load=fetchLiraJpeg){
 let memo;
 return async html=>{
   const list=liraPhotos(html);
   if(!list.length)return [];
   const key=JSON.stringify(['usd','gold','other'].map(k=>list.find(x=>x.kind===k)));
   if(memo?.key===key&&memo.expires>Date.now())return structuredClone(memo.rows);
   const rows=await readPhotos(html,load);
   if(rows.length&&rows.every(r=>r.result))memo={key,expires:Date.now()+90000,rows:structuredClone(rows)};
   else memo=null;
   return rows;
 };
}
export const readMarketPhotos=photoReader();
