import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {buildRates,photoDecision} from '../src/rates.js';
import {recordSample,report} from '../../qa/market-watch.js';
import {phonePhoto} from '../../app/www/lib/phone-photos.js';
import {liraPhotos,readPhotos} from '../src/bulletin.js';
const at=n=>new Date(Date.now()-n*60000).toISOString();
const pair=v=>({buy:v,sell:v+1});
const text=(n,city='damascus',source='other')=>({ok:true,kind:'site',channel:source,data:{post_time:at(4),usd_syp:pair(n),city}});
const photo=(kind,age,n)=>({id:'200',time:at(age),kind,result:{post_time:at(age),image_id:'200',...(kind==='usd'?{usd_syp:pair(n)}:{gram:n})}});
const read=(image,extraSources)=>buildRates(['syp2day'],async()=>'<html></html>',async()=>null,{extraSources,readPhotos:async()=>[image]});
async function snapshot(r){
 let data;
 await recordSample({prepare:()=>({first:async()=>null,bind:(_b,_t,d)=>({run:async()=>{data=JSON.parse(d)}})})},r);
 return data.feeds[0].photos[0];
}
test('a read but rejected image is not recorded as selected',async()=>{
 const r=await read(photo('usd',1,165),[text(142)]);
 const p=await snapshot(r);
 assert.ok(p.extracted);assert.equal(p.accepted,false);assert.equal(p.parts.usd_syp.status,'rejected');assert.match(p.parts.usd_syp.reason,/2٪/);
 assert.equal(r.usd_syp.buy,142);
});
test('an actual selection has a matching channel and image ID, fallback cannot claim it',async()=>{
 const r=await read(photo('usd',1,142),[text(142)]);
 assert.equal(r.source,'syp2day');assert.equal((await snapshot(r)).accepted,true);
 assert.equal((await snapshot({...r,stale_fallback:true})).accepted,false);
 assert.equal(photoDecision({kind:'usd',id:'other',pair:pair(142)},r).accepted,false);
});
test('compatible image and website count as a single publisher',async()=>{
 const r=await read(photo('usd',1,142),[text(142,'damascus','sp-today.com')]);
 assert.equal(r.quotes.usd_syp.status,'single');assert.equal(r.quotes.usd_syp.independent,1);
});
test('an image older than an adopted text is comparison only',async()=>{
 const r=await read(photo('usd',12,142),[text(142)]);
 const p=await snapshot(r);
 assert.equal(p.accepted,false);assert.equal(p.parts.usd_syp.status,'comparison');
});
test('an obsolete image cannot become a new market quote',async()=>{
 const r=await read(photo('usd',275,142),[text(142)]);
 assert.match((await snapshot(r)).parts.usd_syp.reason,/قديمة/);
});
test('quotes from different named cities cannot independently confirm each other or the general photo',async()=>{
 const a=text(142),b=text(142,'aleppo','local');
 const r=await buildRates([],null,async()=>null,{extraSources:[a,b]});
 assert.equal(r.quotes.usd_syp.status,'single');
 assert.equal((await snapshot(await read(photo('usd',1,142),[b]))).accepted,false);
});
test('gold is traced per grade, including a partial decision',async()=>{
 const g=buy=>({buy,sell:buy+150,cur:'syp'});
 const prices={18:g(12300),21:g(14500),24:g(16700)};
 const feed=text(142);feed.gold={gram:{...prices,18:g(13000)},post_time:at(4)};
 const r=await read(photo('gold',1,prices),[feed]);
 const p=await snapshot(r);
 assert.ok(p.accepted);assert.equal(p.parts.gold_18.status,'rejected');
 for(const k of [21,24])assert.equal(p.parts['gold_'+k].status,'selected');
 assert.equal(r.gold.syp_buy[18],13000);
});
test('legacy audit flags never claim a verified selection',async()=>{
 const row={at:1,report:JSON.stringify({feeds:[{photos:[{id:'1',accepted:true}]}]})};
 const r=await report({prepare:()=>({all:async()=>({results:[row]})})});
 const p=r.records[0].feeds[0].photos[0];assert.equal(p.accepted,null);assert.equal(p.extracted,true);
});
test('forwarded cards and arbitrary media links are not fetched',async()=>{
 const msg=(body,host='cdn1.telesco.pe')=>'<div class="tgme_widget_message_wrap"><div data-post="syp2day/12"><a class="tgme_widget_message_photo_wrap" style="background-image:url(https://'+host+'/a.jpg)"></a>'+body+'<time datetime="'+at(1)+'"></time></div></div>';
 assert.equal(liraPhotos(msg('tgme_widget_message_forwarded_from')).length,0);
 assert.equal(liraPhotos(msg('','x.invalid')).length,0);
 let count=0;
 await readPhotos(msg('')+msg(''),async()=>{count++;throw Error()});assert.equal(count,1);
 globalThis.window={Capacitor:{Plugins:{CapacitorHttp:{get:()=>{throw Error('unexpected_network')}}}}};
 await assert.rejects(phonePhoto({src:'https://wrong.invalid/test.jpg'}),/invalid image host/);
 delete globalThis.window;
});
test('the portable build includes the picker and local reader',()=>{
 const code=fs.readFileSync(new URL('../../app/ios/App/App/AppDelegate.swift',import.meta.url),'utf8');
 assert.ok(code.includes('registerPluginInstance(BulletinPhotoPlugin())')&&code.includes('config.selectionLimit = 1'));
 const ui=fs.readFileSync(new URL('../../app/www/lib/photo-sheet.js',import.meta.url),'utf8');
 assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(ui));
 assert.ok(ui.includes('URL.revokeObjectURL')&&ui.includes('identifyPhoto(pic)'));
});
test('a text price outside the 30 minute window explains the rejection',async()=>{
 const r=await read(photo('usd',45,142),[text(142)]);
 const p=await snapshot(r);assert.equal(p.accepted,false);assert.match(p.parts.usd_syp.reason,/30 دقيقة/);
});
