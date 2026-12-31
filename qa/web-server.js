import {walletRoute} from './vault-route.js';
import {historyPoint,observations} from '../app/www/lib/history.js';
import {pushRoute,sendUpdates,recordSample,report} from './market-watch.js';
import {readMarketPhotos} from '../worker/src/photos.js';
import {liraPhotos} from '../worker/src/bulletin.js';
import {buildRates,DEFAULTS,photoDecision,trackLayout} from '../worker/src/rates.js';
import {sourceURL} from '../worker/src/parser.js';
import {assets} from './assets.js';
const names=DEFAULTS.CHANNELS.split(',');
const respond=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const read=async(db,id)=>JSON.parse((await db.prepare('SELECT json FROM settings WHERE id=?').bind(id).first())?.json||'null');
const put=(db,id,data)=>db.prepare('INSERT OR REPLACE INTO settings(id,json) VALUES(?,?)').bind(id,JSON.stringify(data)).run();
let pending=null;
async function request(url,kind='text'){
  const c=new AbortController(), timer=setTimeout(()=>c.abort(),5000);
  try{
    const r=await fetch(url,{signal:c.signal,redirect:'follow',headers:{'Accept-Language':'ar,en'}});
    if(!r.ok)throw Error('HTTP '+r.status);
    return await r[kind]();
  } finally{clearTimeout(timer);}
}
async function collect(env,last,cfg){
  const db=env.DB,quality=await read(db,'quality')||{};
  const extraSources=[];
  if (cfg.override?.until>Date.now())extraSources.push({channel:'المطوّر',kind:'manual',ok:true,data:cfg.override});
  if(env.WHATSAPP_FEED_URL?.startsWith('https://')&&cfg.wa!==false){
    try{
      const d=await request(env.WHATSAPP_FEED_URL,'json');
      if(!d.post_time||d.stale_fallback)throw Error();
      extraSources.push({channel:'whatsapp',kind:'whatsapp',ok:true,data:d,gold:d.gold});
    }catch{extraSources.push({channel:'whatsapp',kind:'whatsapp',ok:false,error:'تعذّر الجلب'});}
  }
  const next=await buildRates(cfg.order||names,ch=>request(sourceURL(ch)),async()=>{
    const cached=await read(db,'fx');
    if(cached && Date.now()-cached.time<21600000)return cached.rates;
    try{const fx=await request(DEFAULTS.FX_API,'json');
      if(!fx.rates?.EUR)throw Error();
      await put(db,'fx',{rates:fx.rates,time:Date.now()});
      return fx.rates;
    }catch{if(cached && Date.now()-cached.time<86400000)return cached.rates;throw Error('FX');}
  },{quality,extraSources,readPhotos:readMarketPhotos,last:last?.source_kind==='manual'?null:last});
  const fallback=next.error || (next.source_kind!=='manual' && last && last.source_kind!=='manual' && Date.parse(next.post_time)<Date.parse(last.post_time));
  if(fallback)for(const row of next.sources_tried)for(const p of row.photos||[])p.decision=photoDecision(p,{...next,stale_fallback:true});
  const now=Date.now(),status={at:now,rows:next.sources_tried,ignored:next.rejected||[],grades:next.gold?.grades};
  for(const r of next.sources_tried){
    if(!names.includes(r.channel))continue;
    const prev=quality[r.channel]||{score:.5};
    const fresh=r.ok && now-Date.parse(r.post_time)<14400000;
    const close=fresh&&next.usd_syp&&['buy','sell'].every(k=>
      Math.max(r.usd_syp[k],next.usd_syp[k])/Math.min(r.usd_syp[k],next.usd_syp[k])<=1.02);
    const score=.9*prev.score+.1*(close?1:fresh?.4:0);
    quality[r.channel]={score,at:now};
  }
  await put(db,'quality',quality);
  status.layout=trackLayout((await read(db,'status'))?.layout,next.sources_tried.find(row=>row.channel==='syp2day')?.photos,now);
  await put(db,'status',status);
  if(fallback){
    return last && last.source_kind!=='manual'?{...last,stale_fallback:true,sources_tried:next.sources_tried,rejected:next.rejected||[]}:next.error?next:{error:'توقيت قديم'};
  }
  if((await read(db,'policy'))?.version!==cfg.version)return {error:'تغيّر ترتيب المصادر، أعد المحاولة'};
  const ts=Date.parse(next.post_time),g=next.gold;
  if(next.source_kind!=='manual'&&!next.disagree){
    const point=historyPoint(next);
    const daily=await read(db,'daily44')||[];
    await put(db,'daily44',observations(daily,point,now));
    if(Object.keys(point.items).length)
    await db.batch([db.prepare('INSERT OR REPLACE INTO quotes(bucket,json) VALUES(?,?)').bind(Math.floor(Date.parse(point.t)/3600000),JSON.stringify(point)),
      db.prepare('DELETE FROM quotes WHERE bucket < ?').bind(Math.floor(now/3600000)-8784)]);
  }
  if(next.source_kind==='manual')return {...next,manual_until:cfg.override.until};
  await put(db,'last',next); return next;
}
async function prices(env){
  const [last,policy,status]=await Promise.all(['last','policy','status'].map(k=>read(env.DB,k)));
  const cfg=policy||{};
  if(!(cfg.override?.until>Date.now()) && last && Date.now()-Date.parse(last.fetched)<27000 && (!cfg.version||Date.parse(last.fetched)>cfg.version)
    && (last.source_kind!=='manual'||cfg.override?.until>Date.now()))return last;
  if(!(cfg.override?.until>Date.now()) && status && Date.now()-status.at<25000 && status.at>(cfg.version||0) && last && last.source_kind!=='manual'&&Date.parse(last.fetched)<status.at-2000)return {...last,stale_fallback:true};
  if(!pending)pending=collect(env,last,cfg).finally(()=>pending=null);
  return pending;
}
const digest=s=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
const fingerprint=async s=>Array.from(new Uint8Array(await digest(s)),b=>b.toString(16).padStart(2,'0')).join('');
async function login(req,env){
  if(req.method!=='POST'||!req.headers.get('Content-Type')?.startsWith('application/json'))return respond({},415);
  const now=Date.now(),db=env.DB;
  const prior=await read(db,'attempts');
  const attempts=prior?.until>now?prior:{count:0,until:now+60000};
  if(attempts.count>=5)return respond({},429);
  const {password}=await req.json();
  if(!env.STATS_KEY||typeof password!=='string'||!crypto.subtle.timingSafeEqual(await digest(password),await digest(env.STATS_KEY))){
    await put(db,'attempts',{...attempts,count:attempts.count+1});
    return respond({},401);
  }
  const key=crypto.randomUUID()+crypto.randomUUID();
  await put(db,'session',{hash:await fingerprint(key),until:now+300000});
  await put(db,'attempts',null);
  return respond({key});
}
async function manage(req,env){
  const db=env.DB, session=await read(db,'session');
  const key=req.headers.get('X-Sarraf-Session');
  if(!key||!session||session.until<=Date.now()||await fingerprint(key)!==session.hash)return respond({},401);
  if(new URL(req.url).pathname==='/audit')return respond(await report(db));
  if(req.method==='DELETE'){await put(db,'session',null);return respond({ok:true});}
  if(req.method==='POST'){
    if(!req.headers.get('Content-Type')?.startsWith('application/json'))return respond({},415);
    const c=await req.json();
    if(!Array.isArray(c.order)||!c.order.length||c.order.some(n=>!names.includes(n))||new Set(c.order).size!==c.order.length)return respond({},400);
    const cfg={version:Date.now(),order:c.order,wa:!!c.wa};
    if(c.manual){
      const {buy,sell}=c.manual;
      if(!Number.isFinite(buy)||!Number.isFinite(sell)||buy<50||buy>sell||sell>2000||sell>buy*1.2)return respond({},400);
      cfg.override={usd_syp:{buy,sell},post_time:new Date().toISOString(),until:Date.now()+900000};
    }
    await put(db,'policy',cfg);
  }
  const [policy,status,quality,last]=await Promise.all(['policy','status','quality','last'].map(k=>read(db,k)));
  return respond({policy,status,quality,latest:last?.source,wa:!!env.WHATSAPP_FEED_URL,names});
}
export default {
  async scheduled(event,env,ctx){
    const data=await prices(env);
    if(data.source_kind==='manual')return;
    await recordSample(env.DB,data);
    if(!PUBLIC_SITE)await sendUpdates(data,env);
  },
  async fetch(req,env,ctx){
    const path=new URL(req.url).pathname;
    try{
      // Owner-only services require the private host's authenticated identity.
      if(PUBLIC_SITE && (req.method!=='GET'||['/admin','/manage','/login','/audit','/push','/vault44','/bulletin'].includes(path)))
        return respond({},404);
      if(path==='/vault44')return await walletRoute(req,env.DB,fingerprint,respond);
      if(path==='/push')return pushRoute(req,env);
      if(path==='/audit'&&req.method==='GET')return manage(req,env);
      if(path==='/login')return await login(req,env);
      if(path==='/manage'&&['GET','POST','DELETE'].includes(req.method))return await manage(req,env);
      if(req.method!=='GET')return respond({},405);
      if(path==='/bulletin'){
        // Inspect only a recent syp2day publication. Never accept a remote URL.
        const q=new URL(req.url).searchParams,before=q.get('before'),id=q.get('id');
        if([before,id].some(x=>x!==null&&!/^[0-9]{1,10}$/.test(x)))return respond({},400);
        const photos=liraPhotos(await request(sourceURL('syp2day',before?'before='+before:''))).filter(p=>['usd','gold'].includes(p.kind));
        if(!id)return respond(photos.map(({id,kind,time})=>({id,kind,time})));
        const photo=photos.find(p=>p.id===id);
        if(!photo)return respond({},404);
        const r=await fetch(photo.src,{redirect:'error',signal:AbortSignal.timeout(5500)});
        if(!r.ok||!r.headers.get('content-type')?.startsWith('image/jpeg')||Number(r.headers.get('content-length'))>2000000)return respond({},502);
        const b=await r.arrayBuffer();
        if(b.byteLength>2000000||new Uint8Array(b)[0]!==255)return respond({},502);
        return new Response(b,{headers:{'Cache-Control':'private, no-store','Content-Type':'image/jpeg','X-Content-Type-Options':'nosniff'}});
      }
      if(path==='/rates'){
        const data=await prices(env);
        if(!PUBLIC_SITE&&data.source_kind!=='manual')ctx.waitUntil(Promise.allSettled([recordSample(env.DB,data),sendUpdates(data,env)]));
        if(PUBLIC_SITE){
          const {sources_tried,rejected,...result}=data;
          return respond(result,data.error?503:200);
        }
        return respond(data,data.error?503:200);
      }
      if(path==='/history'){
        const rows=await env.DB.prepare('SELECT json FROM quotes ORDER BY bucket DESC LIMIT 8784').all();
        return respond({daily:await read(env.DB,"daily44")||[],points:rows.results.reverse().map(x=>JSON.parse(x.json))});
      }
      const entry=assets[path==='/'?'/index.html':path];
      if(!entry || !Array.isArray(entry))return respond({},404);
      return new Response(Uint8Array.from(atob(entry[1]),c=>c.charCodeAt(0)),{headers:{'Content-Type':entry[0],'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
    }catch{return respond({error:'تعذر تحديث البيانات حالياً'},503);}
  }
};
