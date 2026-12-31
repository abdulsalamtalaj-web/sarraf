import {Miniflare,Response,convertV4MiniflareOptions} from 'miniflare';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync as read,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {report,recordSample} from '../../qa/market-watch.js';
import {photoReader} from '../src/photos.js';
const root=fileURLToPath(new URL('../../',import.meta.url));
const fixtures=process.env.SARRAF_SAMPLES||root+'../samples';
const ts=age=>new Date(Date.now()-age*60000).toISOString();
const refTime=ts(4);
function ref(code,buy,sell){return {code,updated_at:refTime,cities:{damascus:{buy,sell}}}}
const source={allCurrencies:[ref('USD',14200,14300),ref('EUR',15090,15320),ref('TRY',273,277)],
 gold:{karats:[[24,16500,16800],[21,14300,14600],[18,12200,12500]].map(([k,b,s])=>({...ref('G'+k,b*100,s*100),karat:k+'K'}))}};
const page='<script>self.__next_f.push('+JSON.stringify([1,JSON.stringify(source)])+')</script>';
function cards(when){return [['18628','usd','الدولار'],['18629','gold','الذهب']].map(([id,k,c])=>
 '<div class="tgme_widget_message_wrap"><div data-post="syp2day/'+id+'"><a class="tgme_widget_message_photo_wrap" style="background-image:url(https://cdn1.telesco.pe/'+k+id+'.jpg)"></a><div class="tgme_widget_message_text">'+c+'</div><time datetime="'+when+'"></time></div></div>').join('')}
const hasImages=existsSync(fixtures+'/usd18628.jpg')&&existsSync(fixtures+'/gold18629.jpg');
const recent=cards(ts(1));
let captured;
await recordSample({prepare:s=>({first:async()=>({started:Date.now()-72*3600000}),bind:(b,t,report)=>({run:()=>captured=report})})},{error:'missing'});
assert.equal(JSON.parse(captured).status,'error');
const summary=await report({prepare:sql=>({all:async()=>({results:[7,2,1].map(n=>({at:n*300000,report:captured}))})})});
assert.equal(summary.missing,4);assert.equal(summary.latest,2100000);assert.equal(summary.gaps.length,1);
console.log('Sampling continues beyond 48h, 4 missing buckets reported');
let attempts=0;
const broken=photoReader(async()=>{attempts++;throw Error()});
for(let i=0;i<2;i++)assert.ok((await broken(recent)).every(x=>x.reason&&!x.result));
assert.equal(attempts,4);
for(const type of ['index','live','web']){
 const web=type==='web';
 const script=web?read(process.argv[2],'utf8'):(await build({entryPoints:[root+'worker/src/'+type+'.js'],bundle:true,format:'esm',loader:{'.html':'text'},write:false})).outputFiles[0].text;
 let calls=0,images=0;
 const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,compatibilityDate:'2025-10-01',modules:true,script,
  ...(type==='live'?{durableObjects:{MARKET:{className:'Market',useSQLite:true}}}:{}),
  ...(web?{d1Databases:['DB']}:{}),
  bindings:{CHANNELS:'sp-today.com,syp2day'},
  outboundService:async req=>{
    const u=new URL(req.url);calls++;
    if(u.hostname==='sp-today.com')return new Response(page);
    if(u.hostname==='open.er-api.com')return Response.json({result:'success',rates:{EUR:.93,TRY:52}});
    if(u.hostname==='t.me'&&u.pathname.endsWith('syp2day'))return new Response(recent);
    if(u.hostname==='cdn1.telesco.pe'&&['/usd18628.jpg','/gold18629.jpg'].includes(u.pathname)){
      images++;
      if(hasImages)return new Response(read(fixtures+u.pathname),{headers:{'Content-Type':'image/jpeg'}});
    }
    return new Response('unavailable',{status:503});
  }}));
 try{
   const url=await mf.ready;
   const get=path=>mf.dispatchFetch(new URL(path,url));
   if(web){
    const db=await mf.getD1Database('DB');
    for(const sql of read(root+'qa/schema.sql','utf8').trim().split('\n'))await db.prepare(sql).run();
    for(const path of ['/manage','/vault44','/bulletin','/admin','/audit','/login','/push'])assert.equal((await get(path)).status,404);
    assert.equal((await (await get('/manifest.webmanifest')).json()).name,'صرّاف');
    const cfg=await (await get('/config.js')).text();assert.ok(cfg.includes('PUBLIC_WEB:true')&&!cfg.includes('PRIVATE_PREVIEW'));
    await (await mf.getWorker()).scheduled({cron:'*/5 * * * *'});
    assert.equal((await db.prepare('select count(*) n from checks').first()).n,1);
   }
   if(type==='live'){
    assert.equal((await get('/rates')).status,503);assert.equal(calls,0);
    await (await mf.getWorker()).scheduled({cron:'* * * * *'});
   }
   const before=calls;
   const r=await get('/rates'),d=await r.json();
   assert.equal(r.status,200,JSON.stringify(d.error));
   assert.equal(images,2);
   assert.equal(d.parser_v,3);
   if(type==='live')assert.equal(calls,before);
   if(type!=='index')assert.ok(!d.sources_tried&&!d.rejected);
   assert.equal(d.quotes.usd_syp.independent,1);
   assert.deepEqual(d.usd_syp,{buy:142,sell:hasImages?142.75:143});
   assert.deepEqual(d.try_syp,{buy:2.73,sell:2.77});
   for(const [k,b,s] of [[24,16500,16800],[21,14300,14600],[18,12200,12500]]){
    assert.equal(d.gold.syp_buy[k],b);assert.equal(d.gold.syp[k],s);
    if(hasImages)assert.equal(d.quotes['gold_'+k].image_id,'18629');
   }
   if(hasImages)assert.equal(d.quotes.usd_syp.image_id,'18628');
   console.log(type,'USD, TRY, 18/21/24 buy and sell OK',hasImages?'two real JPEGs (simulated timestamps)':'failed photo downloads, text fallback');
 }finally{await mf.dispose()}
}
