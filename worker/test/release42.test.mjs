import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSP} from '../src/parser.js';
import {buildRates,preserveGold} from '../src/rates.js';
import {parseEntry,recordSale,realized,validateBook,valuationWarning} from '../../app/www/lib/trades.js';
import {backup,restore,vault} from '../../app/www/lib/vault.js';
import {bids,evaluate} from '../../app/www/lib/portfolio.js';
import {historyPoint,series} from '../../app/www/lib/history.js';
import {exact} from '../../app/www/lib/amount-choice.js';
import {deliverable,validSubscription,sendUpdates} from '../../qa/market-watch.js';
const ts=(min=1)=>new Date(Date.now()-min*60000).toISOString();
const item={asset:'G18',currency:'USD',qty:2,unit:88,date:'2026-01-01'};
const book={rows:[item],sales:[]},spot={buy:142,sell:143};
const grade=(value,cur='syp')=>({buy:value,sell:value+(cur==='usd'?1:100),cur});
const feed=(channel,gram,n=1)=>({ok:true,channel,kind:'site',data:{post_time:ts(n),usd_syp:spot},gold:{post_time:ts(n),gram}});
const calc=(extraSources,last)=>buildRates([],null,async()=>null,{extraSources,last});
test('SP retains a standalone 18k quote, discards malformed and future prices',()=>{
 const row=(karat,n)=>({karat,updated_at:ts(n),cities:{damascus:{buy:1230000,sell:1260000}}});
 const data={allCurrencies:[{...row('',1),code:'USD',cities:{damascus:{buy:14200,sell:14300}}}],
 gold:{karats:[row('24K',-30),row('18K',2),row('18K',4),null]}};
 const p=parseSP('<script>self.__next_f.push('+JSON.stringify([1,JSON.stringify(data)])+')</script>');
 assert.deepEqual(Object.keys(p.gold.gram),['18']);assert.equal(p.gold.times[18],data.gold.karats[1].updated_at);
});
test('karat disagreement does not taint 21k or create an 18k historical trade',async()=>{
 const a=feed('a',{21:grade(14500),18:grade(12200)},4);
 const b=feed('b',{21:grade(14550),18:grade(13500)},2);
 const c=feed('c',{21:grade(14500),18:grade(12250)},5);
 const r=await calc([a,b,c]);
 assert.equal(r.quotes.gold_21.status,'verified');assert.equal(r.gold.syp_buy[21],14550);
 assert.equal(r.quotes.gold_18.status,'conflict');assert.equal(r.gold.syp_buy[18],12200);
 assert.equal(r.quotes.gold_24.status,'derived');
 assert.ok(valuationWarning(r,book.rows,true).includes('اختلاف'));
 const point=historyPoint(r);
 assert.equal(point.items.g18,undefined);assert.equal(point.items.g21.buy,14550);
 assert.equal(series([point,point],'g21','buy',7).length,1);
 assert.equal(series([point],'g18','sell',7).length,0);
});
test('earlier 21k never overwrites a newer 18k from another source',async()=>{
 const old=await calc([feed('first',{21:grade(14500),18:grade(12200)},5)]);
 const b=feed('second',{21:grade(14400),18:grade(12250)},2);
 b.gold.times={21:ts(7),18:ts(1)};
 for(const r of [await calc([b],old),await calc([b])]){
   preserveGold(r,old);
   assert.equal(r.quotes.gold_21.status,'cached');
   assert.equal(r.gold.syp_buy[21],14500);assert.equal(r.gold.syp_buy[18],12250);
   assert.equal(r.quotes.gold_18.source,'second');
 }
});
test('expired local fallback and an isolated missing side',async()=>{
 const old=await calc([feed('old',{21:grade(14500)},3000)]);
 const r=await calc([feed('empty',{})],old);
 preserveGold(r,old);assert.equal(r.gold,null);
 const single=await calc([feed('x',{18:{cur:'usd',value:88}})]);
 assert.equal(evaluate(book.rows,bids(single),143).gain,null);
});
test('direct gold in USD has no implicit currency conversion loss',async()=>{
 const r=await calc([feed('a',{18:grade(88,'usd')})]);
 assert.equal(evaluate(book.rows,bids(r),143).gain,0);
 assert.match(valuationWarning(r,book.rows,false),/مؤقت/);
 assert.match(valuationWarning(r,book.rows,true,Date.now()+5*3600000),/قديمة/);
});
test('ambiguous western punctuation and explicit Arabic separators',()=>{
 for(const s of ['1,250','١،٢٥٠','1.250']){
  assert.ok(Number.isNaN(parseEntry(s).number));assert.deepEqual(parseEntry(s).candidates,[1250,1.25]);
 }
 assert.equal(parseEntry('١٬٢٥٠').number,1250);assert.equal(parseEntry('١٫٢٥٠').number,1.25);
 assert.equal(parseEntry(exact(2.735)).number,2.735);
});
test('partial sale, overselling, dates, full sale, original cost and legacy migration',()=>{
 const s=recordSale(book,0,.5,100,item.date);
 assert.deepEqual(realized(s.sales),[['USD',6]]);assert.equal(s.rows[0].qty,1.5);assert.equal(item.qty,2);
 assert.throws(()=>recordSale(s,0,1.6,90,item.date));
 assert.throws(()=>recordSale(s,0,.6,90,'2025-12-01'));
 const closed=recordSale(s,0,1.5,82,item.date);
 assert.equal(closed.rows.length,0);assert.deepEqual(realized(closed.sales),[['USD',-3]]);
 assert.equal(validateBook([{...item,currency:undefined}]).rows[0].currency,'SYP');
 assert.throws(()=>validateBook([{...item,date:'2026-02-30'}]));
});
test('encrypted restore, wrong password, altered data, local lock and concurrent edits',async()=>{
 const pass='test-wallet-plaintext';
 const text=await backup(book,pass);
 assert.ok(!text.includes('G18'));assert.deepEqual(await restore(text,pass),book);
 await assert.rejects(restore(text,'wrong'));
 const damage=JSON.parse(text);damage.data=(damage.data[0]==='A'?'B':'A')+damage.data.slice(1);
 await assert.rejects(restore(JSON.stringify(damage),pass));
 let cache=JSON.stringify([item]);
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>cache,setItem:(key,value)=>{cache=value}}});
 const v=vault();assert.deepEqual(v.read(),book);await v.persist(book,'password',pass);v.lock();
 assert.ok(v.locked);assert.ok(!cache.includes('G18'));await assert.rejects(v.unlock('wrong'));
 assert.deepEqual(await v.unlock(pass),book);
 cache='[]';await assert.rejects(v.persist(book));assert.equal(cache,'[]');
});
test('opt-in web notifications are signed locally and never sent on conflicting, stale or manual quotes',async()=>{
 const r=await calc([feed('a',{})]);assert.ok(deliverable(r));
 for(const d of [{source_kind:'manual'},{post_time:ts(260)},{disagree:true},{stale_fallback:true}])assert.ok(!deliverable({...r,...d}));
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const raw=async p=>Buffer.from(await crypto.subtle.exportKey('raw',p.publicKey)).toString('base64url');
 const sub={endpoint:'https://fcm.googleapis.com/test',keys:{p256dh:await raw(await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits'])),auth:Buffer.alloc(16,4).toString('base64url')}};
 assert.ok(validSubscription(sub));assert.ok(!validSubscription({...sub,endpoint:'https://wrong.example'}));
 const row={sub:JSON.stringify(sub),id:'test',last:''};
 const env={PUSH_ORIGIN:'https://example.test',PUSH_KEY:await raw(pair),PUSH_SECRET:(await crypto.subtle.exportKey('jwk',pair.privateKey)).d,
   DB:{prepare:()=>({all:async()=>({results:[row]}),bind:last=>({run:async()=>{row.last=last;return {meta:{changes:1}}}})})}};
 const original=globalThis.fetch;let calls=[];
 try{
   globalThis.fetch=async(url,options)=>{calls.push(options);return new Response(null,{status:201})};
   await sendUpdates(r,env);await sendUpdates(r,env);assert.equal(calls.length,1);
   assert.equal(calls[0].headers['content-encoding'],'aes128gcm');assert.ok(calls[0].body.byteLength>100);
 }finally{globalThis.fetch=original}
});
