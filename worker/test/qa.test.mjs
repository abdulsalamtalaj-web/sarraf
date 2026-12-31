import assert from 'node:assert/strict';
import test from 'node:test';
import {parseAmount,parseBulletin,parseSP,sourceURL} from '../src/parser.js';
import {buildRates} from '../src/rates.js';
const stamp=(age=0)=>new Date(Date.now()-age*60000).toISOString();
const pair=n=>({buy:n,sell:n+1});
const feed=(channel,n,age=0,rest={})=>({channel,kind:'telegram',ok:true,data:{usd_syp:pair(n),post_time:stamp(age),...rest}});
const last=feed('base',140,75).data;
const calc=(extraSources,opts={})=>buildRates([],null,async()=>null,{extraSources,...opts});
test('numeric grouping and decimal input',()=>{
  for(const [s,v] of [['12,5',12.5],['١٢٫٥',12.5],['1,250',1250],['0,025',.025],['1.250,50',1250.5]])assert.equal(parseAmount(s),v);
  assert.ok(Number.isNaN(parseAmount('1,,2')));
});
test('Turkish lira 3 decimals',()=>{
  const q=parseBulletin('الدولار الأمريكي\nشراء: 146\nمبيع: 147\nالتركي\nشراء: 3.050\nمبيع: 3.090');
  assert.deepEqual(q.try_syp,{buy:3.05,sell:3.09});
});
test('site units, timestamps, wrong directions and routes',()=>{
 const page=(buy,sell,time=stamp())=>'<script>self.__next_f.push('+JSON.stringify([1,JSON.stringify({allCurrencies:[{code:'USD',cities:{damascus:{buy,sell}},updated_at:time}]})])+')</script>';
 assert.deepEqual(parseSP(page(14000,14100)).data.usd_syp,pair(140));
 for(const p of [page(140,141),page(14100,14000),page(14000,14100,stamp(-20)),page(14000,14100,'')])assert.equal(parseSP(p),null);
 assert.equal(sourceURL('sp-today.com'),'https://sp-today.com/');
 assert.equal(sourceURL('syp2day'),'https://t.me/s/syp2day');
 assert.throws(()=>sourceURL('../test'));
});
test('reject lone jump, stale confirmation, duplicate provider',async()=>{
 const site=feed('sp-today.com',170);
 for(const more of [[],[feed('syp2day',170)],[feed('another',170,4320)],[feed('another',170,40)]])
   assert.ok((await calc([site,...more],{last})).error);
 const ok=await calc([site,feed('another',171,4)],{last});
 assert.equal(ok.quotes.usd_syp.status,'verified');
});
test('newest member of independent majority wins',async()=>{
 const r=await calc([feed('a',160),feed('b',142,1),feed('c',141,4)]);
 assert.equal(r.source,'b');assert.equal(r.quotes.usd_syp.status,'conflict');
});
test('choose separate euro time and skip stale euro',async()=>{
 const a=feed('a',140,1),b=feed('b',141,4,{eur_syp:pair(158)});
 const r=await calc([a,b]);assert.equal(r.source,'a');assert.equal(r.quotes.eur_syp.source,'b');
 b.data.times={eur_syp:stamp(600)};assert.equal((await calc([a,b])).eur_syp,null);
});
test('reject future gold and invalid FX',async()=>{
 const f=feed('a',140);f.gold={post_time:stamp(-60),gram:{21:{cur:'usd',value:100}}};
 const r=await buildRates([],null,async()=>({TRY:-1,EUR:Infinity,SAR:'bad'}),{extraSources:[f]});
 for (const name of ['gold','remit','try_syp','eur_syp'])assert.equal(r[name],null);
});
test('local gold retains a single price without manufacturing a second side',async()=>{
 const f=feed('another',146);f.gold={post_time:stamp(),gram:{21:{cur:'syp',value:1630000}}};
 const r=await calc([f]);
 assert.equal(r.gold.syp[21],16300);
 assert.equal(r.gold.syp_buy,null);
 assert.equal(r.gold.usd_buy,null);
 assert.equal(r.gold.estimated,false);
 f.gold.gram[21]={cur:'syp',buy:16290,sell:16300};
 const tight=await calc([f]);
 assert.equal(tight.gold.syp_buy[21],16290);
 assert.ok(tight.gold.usd_buy[21]<tight.gold.usd[21]);
});
test('unconfirmed photos preserve valid text without a second vote',async()=>{
 const card=text=>'<div class="tgme_widget_message_wrap"><time datetime="'+stamp(8)+'"></time><div class="tgme_widget_message_text">'+text+'</div></div>';
 const html=card('الليرة السورية مقابل الدولار<br>شراء: 141<br>مبيع: 142')+
    card('الذهب<br>غرام عيار 21: 1,630,000 ل.س');
 const time=stamp();
 const readPhotos=async()=>['gold','usd'].map(kind=>({kind,time,id:kind,result:{
   image_id:kind,post_time:time,...(kind==='usd'?{usd_syp:pair(145)}:{gram:{21:{cur:'syp',buy:16000,sell:16100}}})
 }}));
 const r=await buildRates(['syp2day'],async()=>html,async()=>null,{readPhotos});
 assert.equal(r.usd_syp.buy,141);
 assert.equal(r.quotes.usd_syp.status,'single');
 assert.equal(r.gold.syp[21],16300);
 assert.equal(r.rejected.length,2);
});
