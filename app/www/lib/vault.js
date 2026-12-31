import {validateBook} from './trades.js';

const enc=new TextEncoder(),dec=new TextDecoder(),KEY='sarraf.wallet.v1';
const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
function b64(bytes){
 let s='';
 for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(s);
}
const raw=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const aes=key=>crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt']);
async function derive(password,salt){
 const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function seal(key,book){
 const iv=rnd(12),data=enc.encode(JSON.stringify(validateBook(book)));
 const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('sarraf.wallet.42')},key,data);
 return {iv:b64(iv),data:b64(new Uint8Array(bytes))};
}
async function open(key,box){
 const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:raw(box.iv),additionalData:enc.encode('sarraf.wallet.42')},key,raw(box.data));
 return validateBook(JSON.parse(dec.decode(bytes)));
}
export async function backup(book,pass){
 if(pass.length<10)throw Error('استخدم 10 محارف على الأقل');
 const salt=rnd(16);
 return JSON.stringify({format:'sarraf-encrypted-1',salt:b64(salt),...await seal(await derive(pass,salt),book)});
}
export async function restore(text,pass){
 if(text.length>3000000)throw Error('ملف كبير');
 const box=JSON.parse(text);
 if(box.format!=='sarraf-encrypted-1'||raw(box.salt).length!==16)throw Error('صيغة غير صالحة');
 return open(await derive(pass,raw(box.salt)),box);
}
export async function download(text){
 const filename='Sarraf-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
 const cap=window.Capacitor;
 if(cap?.isNativePlatform?.()){
   const {Filesystem,Share}=cap.Plugins;
   const file=await Filesystem.writeFile({path:filename,data:text,directory:'CACHE',encoding:'utf8'});
   await Share.share({title:'نسخة مشفّرة من محفظتي',files:[file.uri]});
   return;
 }
 const a=document.createElement('a');
 a.download=filename;
 a.href=URL.createObjectURL(new Blob([text],{type:'application/json'}));
 document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
const auth=()=>window.Capacitor?.Plugins?.WalletAuth;
async function device(meta){
 if(auth()){
   if(meta){
     const {key}=await auth().key({wrapped:meta.wrapped});
     return {key:await aes(raw(key)),meta};
   }
   const bytes=rnd(32),{wrapped}=await auth().key({key:b64(bytes)});
   if(!wrapped)throw Error('enroll');
   return {key:await aes(bytes),meta:{type:'device',wrapped}};
 }
 // A passkey is usable for local encryption only when the authenticator supplies PRF output.
 const salt=meta?raw(meta.salt):rnd(32);
 let id=meta?raw(meta.id):null;
 if(!id){
   const cred=await navigator.credentials.create({publicKey:{
     challenge:rnd(32),rp:{name:'صرّاف'},user:{id:rnd(24),name:'wallet',displayName:'محفظتي'},
     pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
     authenticatorSelection:{userVerification:'required',authenticatorAttachment:'platform'},extensions:{prf:{}}
   }});
   if(!cred?.getClientExtensionResults().prf?.enabled)throw Error('unsupported');
   id=new Uint8Array(cred.rawId);
 }
 const cred=await navigator.credentials.get({publicKey:{challenge:rnd(32),userVerification:'required',
   allowCredentials:[{type:'public-key',id}],extensions:{prf:{eval:{first:salt}}}}});
 const data=cred?.getClientExtensionResults().prf?.results?.first;
 if(!data)throw Error('unsupported');
 return {key:await aes(data),meta:{type:'device',id:b64(id),salt:b64(salt)}};
}
export function vault(){
 let saved=null,session=null,box=null,version=0,busy=false;
 function read(){
  version++;session=null;box=null;
  saved=localStorage.getItem(KEY);
  const value=JSON.parse(saved??'[]');
  if(value?.format==='locked-v1'){box=value;return null}
  return validateBook(value);
 }
 async function persist(book,mode='keep',pass=''){
  if(busy||box&&!session&&mode!=='recover')throw Error('locked');
  busy=true;
  const start=version;
  try{
   let next=session;
   if(mode==='password'||mode==='recover'){
     if(pass.length<10)throw Error('short');
     const salt=rnd(16);
     next={key:await derive(pass,salt),meta:{type:'password',salt:b64(salt)}};
   }else if(mode==='device')next=await device(null);
   else if(mode==='disable')next=null;
   const record=next?{format:'locked-v1',meta:next.meta,...await seal(next.key,book)}:validateBook(book);
   const text=JSON.stringify(record);
   if(version!==start||localStorage.getItem(KEY)!==saved)throw Error('changed');
   localStorage.setItem(KEY,text);
   saved=text;session=next;box=next?record:null;
  }finally{busy=false}
 }
 async function unlock(pass){
  if(!box||busy)throw Error('busy');
  const start=version;
  const meta=box.meta,access=meta.type==='device'?await device(meta):{key:await derive(pass,raw(meta.salt)),meta};
  const book=await open(access.key,box);
  if(version!==start||saved!==localStorage.getItem(KEY))throw Error('changed');
  session=access;return book;
 }
 return {read,persist,unlock,lock(){version++;session=null},get locked(){return !!box&&!session},get mode(){return box?.meta.type}};
}
