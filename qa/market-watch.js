import {photoDecision,marketShift} from '../worker/src/rates.js';
import {buildPushPayload} from '../worker/node_modules/@block65/webcrypto-web-push/dist/lib/main.js';
const ok=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const id=async endpoint=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(endpoint))),b=>b.toString(16).padStart(2,'0')).join('');
export function validSubscription(sub){
 try{
  const u=new URL(sub.endpoint);
  return sub.endpoint.length<=1400&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
   /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)?push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/.test(u.hostname)&&
   /^[A-Za-z0-9_-]{87}$/.test(sub.keys.p256dh)&&/^[A-Za-z0-9_-]{22}$/.test(sub.keys.auth);
 }catch{return false}
}
export async function pushRoute(req,env){
 if(!env.PUSH_KEY||!env.PUSH_SECRET)return ok({enabled:false},503);
 if(req.method==='GET')return ok({key:env.PUSH_KEY});
 if(!['POST','DELETE'].includes(req.method)||req.headers.get('origin')!==new URL(req.url).origin||
   !req.headers.get('content-type')?.startsWith('application/json'))return ok({},403);
 const payload=await req.text();if(payload.length>4096)return ok({},413);
 const sub=JSON.parse(payload);if(!validSubscription(sub))return ok({},400);
 const key=await id(sub.endpoint);
 if(req.method==='DELETE')await env.DB.prepare('DELETE FROM alerts WHERE id=?').bind(key).run();
 else{
  const {n}=await env.DB.prepare('SELECT count(*) AS n FROM alerts').first();
  if(n>=10)return ok({},429);
  await env.DB.prepare('INSERT INTO alerts(id,sub,last) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET sub=excluded.sub').bind(key,JSON.stringify(sub),'').run();
 }
 return ok({ok:true});
}
export function deliverable(r,now=Date.now()){
 const age=now-Date.parse(r?.post_time);
 return !!r?.usd_syp&&age>=0&&age<14400000&&!r.stale_fallback&&!r.disagree&&r.source_kind!=='manual'&&
  ['single','verified'].includes(r.quotes?.usd_syp?.status);
}
export async function sendUpdates(r,env){
 if(!deliverable(r)||!env.PUSH_KEY||!env.PUSH_SECRET)return;
 const db=env.DB;
 const {results}=await db.prepare('SELECT * FROM alerts LIMIT 10').all();
 const usd=JSON.stringify([r.post_time,r.usd_syp.buy,r.usd_syp.sell]);
 for(const row of results){
   const sub=JSON.parse(row.sub);
   if(!validSubscription(sub))continue;
   const previous=row.last.startsWith('{')?JSON.parse(row.last):{usd:row.last};
   const shift=sub.urgent===true?marketShift(r,previous.next||{}):null;
   const ref=JSON.stringify({usd,next:shift?.next});
   if(ref===row.last)continue;
   const claim=await db.prepare('UPDATE alerts SET last=? WHERE id=? AND last=?').bind(ref,row.id,row.last).run();
   if(!claim.meta.changes||(previous.usd===usd&&!shift?.body))continue;
   try{
     const payload=await buildPushPayload({data:{body:shift?.body||'الدولار · شراء '+r.usd_syp.buy+' · مبيع '+r.usd_syp.sell+' ل.س جديدة',stamp:r.post_time},options:{ttl:300,urgency:'high',topic:'sarraf-usd'}},sub,
       {subject:env.PUSH_ORIGIN,publicKey:env.PUSH_KEY,privateKey:env.PUSH_SECRET});
     const res=await fetch(sub.endpoint,{...payload,redirect:'error',signal:AbortSignal.timeout(6000)});
     if([404,410].includes(res.status))await db.prepare('DELETE FROM alerts WHERE id=?').bind(row.id).run();
     else if(!res.ok)throw Error('delivery');
   }catch{
     await db.prepare('UPDATE alerts SET last=? WHERE id=? AND last=?').bind(row.last,row.id,ref).run();
   }
 }
}
export async function recordSample(db,r){
 const now=Date.now();
 const snapshot={source:r.source||null,time:r.post_time,price:r.usd_syp||null,
  try_syp:r.try_syp,try_quote:r.quotes?.try_syp,gold_values:r.gold?{units:r.gold.units,buy:r.gold.syp_buy,sell:r.gold.syp,usd:r.gold.usd,usd_buy:r.gold.usd_buy}:null,
  status:r.error?'error':r.stale_fallback?'cached':r.quotes?.usd_syp?.status,conflict:!!r.disagree,
  feeds:(r.sources_tried||[]).map(f=>({name:f.channel,try_syp:f.try_syp,try_time:f.try_time,gold_times:f.gold_times,gold_time:f.gold_time,usd:f.usd_syp,time:f.post_time,
   photos:f.photos?.map(p=>({id:p.id,time:p.time,kind:p.kind,fault:p.fault,pair:p.pair,gram:p.gram,...photoDecision(p,r)})),gold:f.gold_pairs,ok:f.ok})),
  grades:r.gold?.grades,rejections:r.rejected||[]};
 await db.prepare('INSERT OR IGNORE INTO checks(bucket,at,report) VALUES(?,?,?)')
  .bind(Math.floor(now/300000),now,JSON.stringify(snapshot)).run();
}
export async function report(db){
 const {results}=await db.prepare('SELECT at,report FROM checks ORDER BY bucket DESC LIMIT 576').all();
 const records=results.reverse().map(x=>({at:x.at,...JSON.parse(x.report)}));
 // Older records called every readable image accepted. Preserve their uncertainty.
 for(const record of records)for(const feed of record.feeds||[])for(const p of feed.photos||[]){
   if(!p.parts){p.extracted=p.accepted;p.accepted=null;p.legacy=true}
 }
 const gaps=[];
 for(let i=1;i<records.length;i++){
   const from=records[i-1].at,to=records[i].at;
   const missing=Math.floor(to/300000)-Math.floor(from/300000)-1;
   if(missing>0)gaps.push({from,to,missing});
 }
 return {gaps,missing:gaps.reduce((n,g)=>n+g.missing,0),started:records[0]?.at,latest:records.at(-1)?.at,count:records.length,
   disagreements:records.filter(r=>r.conflict).length,
   stale:records.filter(r=>['error','stale','cached'].includes(r.status)).length,
   grades:records.filter(r=>Object.values(r.grades||{}).some(g=>g.status==='conflict')).length,
   records};
}
