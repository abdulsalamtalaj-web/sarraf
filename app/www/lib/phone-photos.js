// The selected photo never leaves the device. Some WebKit versions need a
// regular Image element to decode a file, even when createImageBitmap exists.
export async function pixels(blob,local=false){
 if(!blob?.size||blob.size>(local?12*1024*1024:2000000))throw Error('size');
 let img,url,canvas;
 try{
   if(typeof createImageBitmap==='function'){
     try{img=await createImageBitmap(blob)}catch{}
   }
   if(!img){
     url=URL.createObjectURL(blob);
     img=new Image();
     await new Promise((resolve,reject)=>{
       img.onload=resolve;img.onerror=()=>reject(Error('format'));img.src=url;
     });
   }
   const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height;
   if(Math.max(w,h)<528||Math.min(w,h)<350||w*h>(local?24000000:2800000))throw Error('dimensions');
   const scale=w>h*1.5?Math.min(1,3350/w,1440/h):Math.min(1,1440/w,3350/h);
   canvas=document.createElement('canvas');
   canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
   const ctx=canvas.getContext('2d',{willReadFrequently:true});
   ctx.drawImage(img,0,0,canvas.width,canvas.height);
   return ctx.getImageData(0,0,canvas.width,canvas.height);
 }finally{
   img?.close?.();if(url)URL.revokeObjectURL(url);
   if(canvas)canvas.width=canvas.height=0;
 }
}
export async function phonePhoto({src}){
 const http=window.Capacitor?.Plugins?.CapacitorHttp;
 if(!http?.get)throw Error('native HTTP unavailable');
 const u=new URL(src);
 if(u.protocol!=='https:'||!/^[-a-z0-9]+\.telesco\.pe$/.test(u.hostname)||u.username||u.password||u.port)throw Error('invalid image host');
 const r=await http.get({url:src,responseType:'arraybuffer',connectTimeout:3200,readTimeout:5200,disableRedirects:true});
 if(r.status!==200||typeof r.data!=='string'||r.data.length>2700000)throw Error('invalid response');
 const bytes=Uint8Array.from(atob(r.data),c=>c.charCodeAt(0));
 if(bytes[0]!==255||bytes[1]!==216)throw Error('not JPEG');
 return pixels(new Blob([bytes],{type:'image/jpeg'}));
}
