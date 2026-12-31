import fs from 'node:fs';
import {Miniflare,Response,convertV4MiniflareOptions} from '../worker/node_modules/miniflare/dist/src/index.js';
import assert from 'node:assert/strict';
import path from 'node:path';
// Use the captured pages if present. Offline fallback is a synthetic fixture.
const sample=(name,fallback)=>fs.existsSync('../testdata/'+name)?fs.readFileSync('../testdata/'+name,'utf8'):fallback;
const snapshot=(code,buy,sell)=>({code,updated_at:new Date().toISOString(),cities:{damascus:{buy,sell}}});
const fixture={allCurrencies:[snapshot('USD',14200,14300),snapshot('EUR',15090,15320),snapshot('TRY',273,277)],
  gold:{karats:[{...snapshot('G21',1445000,1475000),karat:'21K'}]}};
const page='<script>self.__next_f.push('+JSON.stringify([1,JSON.stringify(fixture)])+')</script>';
const web=fs.readFileSync('../web/worker/index.js','utf8');
const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:8902,compatibilityDate:'2025-10-01', modules:true,script:web,
  d1Databases:['DB'],bindings:{STATS_KEY:'local-testing'},
  outboundService: async req=>{
    const u=new URL(req.url);
    if(u.hostname==='t.me'&&u.pathname.endsWith('syp2day')&&fs.existsSync('../samples/usd18626.jpg')){
      const ts='2026-12-29T14:04:26+00:00';
      return new Response([['18626','usd','الدولار'],['18624','gold','الذهب']].map(([id,k,caption])=>'<div class="tgme_widget_message_wrap"><div data-post="syp2day/'+id+'"><a class="tgme_widget_message_photo_wrap" style="background-image:url(https://cdn1.telesco.pe/'+k+id+'.jpg)"></a><div class="tgme_widget_message_text">'+caption+'</div><time datetime="'+ts+'"></time></div></div>').join(''));
    }
    if(u.hostname==='cdn1.telesco.pe'&&['/gold18624.jpg','/usd18626.jpg'].includes(u.pathname))return new Response(fs.readFileSync('../samples'+u.pathname),{headers:{'Content-Type':'image/jpeg'}});
    if(u.hostname==='sp-today.com')return new Response(sample('sp2',page).replaceAll('2026-12-30T00:11:44+03:00',new Date(Date.now()-3600000).toISOString()));
    if(u.hostname==='open.er-api.com')return new Response(sample('fx',JSON.stringify({rates:{EUR:.92,TRY:52,SAR:3.75}})));
    return new Response('Unavailable',{status:403});
  }
}));
try{
 const url=await mf.ready;
 const db=await mf.getD1Database('DB');
 for(const sql of fs.readFileSync('qa/schema.sql','utf8').trim().split('\n'))await db.prepare(sql).run();
 const call=(p,opt)=>mf.dispatchFetch(new URL(p,url),opt);
 let r=await call('/rates');const d=await r.json();console.log('feed',d.source,d.post_time,d.error,d.quotes?.usd_syp?.status);assert.equal(d.source,'sp-today.com');
 if(fs.existsSync('../samples/usd18626.jpg')){
    const photos=d.sources_tried.find(r=>r.channel==='syp2day').photos;
    console.log(photos);assert.equal(photos[0].pair.buy,142);assert.equal(photos[1].pair.sell,14750);
 }
 for(const name of ['/app192.png','/app512.png','/sw.js','/manifest.webmanifest'])assert.equal((await call(name)).status,200);
 assert.equal((await call('/manage')).status,401);
 const html=await call('/').then(r=>r.text());
 for(const part of ['quoteBuy','quoteSell','quoteRefresh','shareBtn','goldList','appleGuide','apple-mobile-web-app-title'])assert.ok(html.includes(part));
 for(const page of [html,await call('/compat43.html').then(x=>x.text())]){
   for(const part of ['photoOpen','photoPicker','photoSheet','photoResults','photoTrace','timesBtn','timesMore','postTime','quoteTime','quoteSources','sourceLine','confidence','goldTime','goldAgeTag','goldKindTag','قراءة صورة نشرة','مصدر النشرة'])assert.ok(!page.includes(part),part);
   assert.match(page,/id="sourceSection"[^>]*hidden/);
 }
 console.log('Simplified main and fallback views verified');
 assert.ok((await call('/config.js').then(r=>r.text())).includes('4.4 QA'));
 assert.equal((await call('/audit')).status,401);
 assert.equal((await call('/bulletin?id=bad')).status,400);
 assert.equal((await call('/vault44')).status,401);
 const {backup,restore}=await import('../app/www/lib/vault.js');
 const box=JSON.parse(await backup({rows:[],sales:[]},'example-only'));
 const remote=(method='GET',data,who='test',origin=url.origin)=>call('/vault44',{method,headers:{'oai-authenticated-user-id':who,'origin':origin,'content-type':'application/json','x-sarraf-sync':'44'},body:data?JSON.stringify(data):undefined});
 const upload={revision:null,box};
 assert.equal((await remote('PUT',upload,'test','https://external.test')).status,403);
 assert.equal((await remote('PUT',{revision:null,box:{...box,rows:[]}})).status,400);
 assert.equal((await remote('PUT',upload)).status,200);
 assert.equal((await remote('PUT',upload)).status,409);
 assert.equal((await remote('GET',null,'second').then(x=>x.json())).revision,null);
 const stored=await remote().then(x=>x.json());
 assert.deepEqual(await restore(JSON.stringify(stored.box),'example-only'),{rows:[],sales:[]});
 const races=await Promise.all([remote('PUT',stored),remote('PUT',stored)]);
 assert.deepEqual(races.map(x=>x.status).sort(),[200,409]);
 assert.equal((await remote('DELETE',stored)).status,409);
 assert.equal((await remote('DELETE',await remote().then(x=>x.json()))).status,200);
 assert.equal((await remote().then(x=>x.json())).revision,null);
 assert.ok((await call('/history').then(x=>x.json())).daily.length);
 console.log('Encrypted sync, identity, concurrent update, deletion and history passed');
 const signin=password=>call('/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});
 assert.equal((await signin('fail')).status,401);
 const headers={'X-Sarraf-Session':(await signin('local-testing').then(r=>r.json())).key,'Content-Type':'application/json'};
 assert.equal((await call('/manage',{headers})).status,200);
 const report=await call('/audit',{headers}).then(r=>r.json());
 assert.equal(report.count,1);assert.ok(report.records[0].price.buy);
 assert.equal((await call('/push')).status,503);
 assert.equal((await call('/manage',{headers,method:'POST',body:JSON.stringify({order:[]})})).status,400);
 assert.equal((await call('/history').then(r=>r.json())).points.length,1);
 for(const route of ['/','/style.css','/app.js','/config.js','/admin','/img/flags/us.svg'])assert.equal((await call(route)).status,200,route);
 const update=async manual=>call('/manage',{headers,method:'POST',body:JSON.stringify({order:['sp-today.com','syp2day','exchange_Currencyy','aboothman33'],manual})});
 assert.equal((await update({buy:150,sell:110})).status,400);
 assert.equal((await update({buy:140,sell:142})).status,200);
 const edited=await call('/rates').then(r=>r.json());
 assert.equal(edited.source_kind,'manual');
 assert.ok(edited.manual_until>Date.now());
 assert.equal((await update(null)).status,200);
 assert.equal((await call('/rates').then(r=>r.json())).source,'sp-today.com');
 assert.equal((await call('/history').then(r=>r.json())).points.length,1);
 assert.equal((await call('/manage',{method:'DELETE',headers})).status,200);
 assert.equal((await call('/manage',{headers})).status,401);
 console.log('Web ready',url.href);
 if(process.argv.includes('--stay'))await new Promise(r=>process.on('SIGTERM',r));
}finally{await mf.dispose()}
