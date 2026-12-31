import fs from 'node:fs';
import jpeg from '../worker/node_modules/jpeg-js/index.js';
import {readLira} from '../worker/src/reader.js';
import {liraPhotos,readPhotos} from '../worker/src/bulletin.js';
import {buildRates} from '../worker/src/rates.js';
import assert from 'node:assert/strict';
const expected={
 18626:[142,143],18625:[141.75,142.5],18623:[141.75,142.5],18622:[141.5,142.5],18621:[141.5,142.5],18619:[141,142],18618:[141,142],18617:[141,142],18616:[142,143],18615:[141,142],18614:[140.5,141.5],18612:[140,141],18611:[139,140],18609:[142,144],18607:[143,145],18605:[143,145],
 18624:[16700,17000,14450,14750,12300,12600],18620:[16550,16850,14350,14650,12200,12500],18613:[16600,16900,14400,14700,12300,12600],18606:[16550,16850,14350,14650,12300,12500]};
const read=(id,kind)=>jpeg.decode(fs.readFileSync('../samples/'+kind+id+'.jpg'),{useTArray:true,tolerantDecoding:false,maxResolutionInMP:.6,maxMemoryUsageInMB:24});
let count=0;
for(const [id,p] of Object.entries(expected)){
 const kind=p.length===2?'usd':'gold';
 const pic=read(id,kind);
 const r=readLira(pic,kind);
 const values=p.length===2?[r?.usd_syp.buy,r?.usd_syp.sell]:[24,21,18].flatMap(k=>[r?.gram[k].buy,r?.gram[k].sell]);
 assert.deepEqual(values,p,id);
 assert.equal(readLira(pic,kind==='gold'?'usd':'gold'),null);
 for(let y=(kind==='usd'?262:258);y<(kind==='usd'?290:277);y++){
   pic.data.fill(100,(pic.width*y+(kind==='usd'?590:280))*4,(pic.width*y+(kind==='usd'?660:355))*4);
 }
 assert.equal(readLira(pic,kind),null,'masked '+id);
 count++;
}
console.log('Matched all buy/sell fields for',count,'images. Rejected all 20 masked copies and wrong layouts.');
const make=(age=0)=>[['usd','18626','الدولار'],['gold','18624','الذهب']].map(([kind,id,cap])=>`<div class="tgme_widget_message_wrap"><div data-post="syp2day/${id}"><a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn1.telesco.pe/${id}.jpg')"></a><div class="tgme_widget_message_text">${cap}</div><time datetime="${new Date(Date.now()-age*60000).toISOString()}"></time></div></div>`).join('');
const run=(age,buy)=>buildRates(['syp2day'],async()=>make(age),async()=>null,{readPhotos:html=>readPhotos(html,({id,kind})=>read(id,kind)),extraSources:buy?[{channel:'exchange_Currencyy',ok:true,data:{post_time:new Date(Date.now()-120000).toISOString(),usd_syp:{buy,sell:buy+1}}}]:[]});
assert.equal(liraPhotos(make().replaceAll('cdn1.telesco.pe','evil.test')).length,0);
assert.equal(liraPhotos(make().replaceAll('syp2day','other')).length,0);
assert.ok((await run(0)).error);
assert.equal((await run(0,142)).quotes.usd_syp.image_id,'18626');
assert.equal((await run(0,135)).source,'exchange_Currencyy');
assert.equal((await run(300,142)).source,'exchange_Currencyy');
assert.equal((await run(0,142)).gold,null);
console.log('Provenance, agreement, isolated, conflicting and stale images passed.');
