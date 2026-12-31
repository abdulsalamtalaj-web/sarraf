import test from 'node:test';
import assert from 'node:assert/strict';
import {allowsAlert,evidence,marketShift,trackLayout,buildRates} from '../src/rates.js';
import {observations,dailyReport} from '../../app/www/lib/history.js';
import {quarterTurn,readOriented} from '../src/bulletin.js';
const now=Date.now(),at=age=>new Date(now-age*60000).toISOString();
const q=age=>({source:'syp2day',post_time:at(age),status:'verified',confirmations:['sp-today.com','second']});
const rates=(v,age=0)=>({post_time:at(age),quotes:{usd_syp:q(age),try_syp:q(age)},usd_syp:{buy:v,sell:v+1}});
test('publisher count and quote age independently affect the confidence index',()=>{
 const r=rates(142,120);
 assert.deepEqual(evidence(r,'usd_syp',now),{n:2,score:70});
 r.quotes.usd_syp.confirmations.pop();
 assert.deepEqual(evidence(r,'usd_syp',now),{n:1,score:45});
 for(const t of [240,-1])assert.equal(evidence(rates(140,t),'usd_syp',now),null);
});
test('reject computed TRY, cached, stale, disputed and manual alerts',()=>{
 for(const status of ['derived','stale','conflict','cached','manual']){
  const r=rates(145);r.quotes.try_syp.status=status;
  assert.equal(allowsAlert(r,'try_syp',now),false);
 }
 assert.ok(!allowsAlert({...rates(145),derived:['try_syp']},'try_syp',now));
});
test('fresh dollar gold cannot conceal old conversion rates',()=>{
 const r=rates(143,255);r.quotes.gold_21=q(3);r.gold={usd:{21:100}};
 assert.equal(evidence(r,'gold_21',now),null);
 r.gold.syp={21:14400};assert.equal(evidence(r,'gold_21',now).n,2);
});
test('urgent shift requires independent current readings, expires and throttles',()=>{
 const a=marketShift(rates(140,20),{},now);
 const b=marketShift(rates(145,4),a.next,now);
 assert.match(b.body,/ارتفع/);
 assert.equal(marketShift(rates(138,3),b.next,now).body,'');
 assert.equal(marketShift(rates(145,4),b.next,now).body,'');
 assert.equal(marketShift(rates(145,4),{usd_syp:{...a.next.usd_syp,t:now-75*60000}},now).body,'');
 const x=rates(146,1);x.quotes.usd_syp.confirmations=['sp-today.com'];
 assert.equal(marketShift(x,a.next,now).body,'');
});
test('daily observations cross midnight Damascus without losing two intrahour changes',()=>{
 const t=Date.parse('2026-12-29T21:04:00Z');
 let a=[];
 for(const [age,buy,computed] of [[6,139],[4,140],[3,144],[3,144],[1,142],[0,230,true]]){
   a=observations(a,{items:{usd:{t:new Date(t-age*60000).toISOString(),buy,sell:buy+1,computed}}},t);
 }
 const d=dailyReport(a,'usd','buy',0,t);
 assert.deepEqual([d.count,d.first[1],d.last[1],d.low,d.high],[3,140,142,140,144]);
 assert.equal(dailyReport(a,'usd','sell',1,t).first[1],140);
});
test('layout failure needs distinct recent posts, unaffected by network outages',()=>{
 const p=(id,n)=>({id,kind:'gold',time:at(n),fault:'layout'});
 let a=trackLayout({},[p(1,15),p(1,15),{...p(2,14),fault:null}],now);
 assert.equal(a.gold.count,1);a=trackLayout(a,[p(3,8)],now);assert.equal(a.gold.count,2);
 assert.equal(trackLayout(a,[{...p(4,5),fault:null,gram:{}}],now).gold.count,0);
 assert.deepEqual(trackLayout(a,[],now+86400000),{});
});
test('rotate RGBA without changing alpha or channel values, reject missing pixels',()=>{
 const img={width:3,height:2,data:Uint8ClampedArray.from({length:24},(_,i)=>i)};
 const turn=quarterTurn(img);assert.equal(turn.data[0],12);
 assert.deepEqual(quarterTurn(quarterTurn(quarterTurn(turn))),img);
 assert.equal(readOriented({...img,width:99999999}),null);
});
test('an offer without a bid cannot qualify a gold photo',async()=>{
 const t=at(2),g={21:{sell:14750,cur:'syp'}},pair={buy:142,sell:143};
 const result=await buildRates(['syp2day'],async()=>'',async()=>null,{extraSources:[{ok:true,channel:'second',kind:'site',data:{usd_syp:pair,post_time:t},gold:{gram:g,post_time:t}}],
 readPhotos:async()=>[{id:'42',kind:'gold',time:t,result:{image_id:'42',post_time:t,gram:{21:{...g[21],buy:14450}}}}]});
 assert.ok(result.rejected?.some(x=>x.image_id==='42'&&x.reason.includes('نصّي')));
});
test('web push records a new verified TRY observation without sending an unchanged dollar twice',async()=>{
 const {sendUpdates}=await import('../../qa/market-watch.js');
 const sub={urgent:true,endpoint:'https://fcm.googleapis.com/send/qa',keys:{auth:'a'.repeat(22),p256dh:'b'.repeat(87)}};
 const r=rates(145,1);r.try_syp={buy:3,sell:3.1};
 const row={id:'1',sub:JSON.stringify(sub),last:JSON.stringify([r.post_time,145,146])};
 const db={prepare:()=>({all:async()=>({results:[row]}),bind:next=>({run:async()=>{row.last=next;return {meta:{changes:1}}}})})};
 await sendUpdates(r,{DB:db,PUSH_KEY:'test',PUSH_SECRET:'test'});
 assert.equal(JSON.parse(row.last).next.try_syp.v,3);
});
