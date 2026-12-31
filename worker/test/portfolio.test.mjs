import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluate,validPosition,bids,balances,movement} from '../../app/www/lib/portfolio.js';
const rows=[{asset:'USD',qty:1000,unit:140},{asset:'G21',qty:10,unit:14000}];
const market={usd_syp:{buy:142,sell:143},gold:{syp_buy:{21:14450},syp:{21:14750}}};
const prices=bids(market);
test('bid valuation and liquidation at dollar ask',()=>{
 const x=evaluate(rows,prices,143);
 assert.equal(x.value,286500);assert.equal(x.old,28650000);
 assert.equal(x.cost,280000);assert.equal(x.gain,6500);assert.equal(x.usd,286500/143);
 assert.equal(evaluate(rows,{USD:100,G21:11500},143).gain,-65000);
});
test('missing gold bid never silently understates portfolio',()=>{
 assert.equal(evaluate(rows,{USD:120},122).value,null);
 assert.equal(evaluate(rows,bids({gold:{syp:{21:1}},usd_syp:{buy:120}}),122).value,null);
});
test('bad inputs and unsafe units',()=>{
 for(const qty of [0,Infinity,-1,NaN,1e15])assert.ok(!validPosition({...rows[0],qty}));
 assert.equal(evaluate([],prices),null);
});
test('matched historical periods only',()=>{
 const now=Date.now(),point=(days,bids)=>({t:new Date(now-days*86400000).toISOString(),bids});
 const hist=[point(30,{USD:115,G21:13500}),point(1,{USD:140,G21:14000})];
 for(const [d,base] of [[30,250000],[1,280000]])assert.equal(movement(rows,prices,hist,d,now),(286500-base)*100/base);
 assert.equal(movement(rows,prices,hist.slice(1),30,now),null);
 assert.equal(movement(rows,prices,[point(1,{USD:140})],1,now),null);
});
const liras=[{asset:'TRY',qty:500,unit:2.55},{asset:'TRY',qty:750,unit:2.7}];
const mixed=[...rows,...liras];
const withTry=bids({...market,try_syp:{buy:2.7335,sell:2.77}});
test('USD, TRY and gold have separate holdings and liquidation equivalents',()=>{
 assert.deepEqual(balances(rows),{USD:1000,TRY:0});
 assert.deepEqual(balances(mixed),{USD:1000,TRY:1250});
 const x=evaluate(mixed,withTry,143,2.77);
 assert.equal(x.cost,283300);
 assert.equal(x.value,289916.875);
 assert.equal(x.old,28991687.5);
 assert.equal(x.gain,6616.875);
 assert.equal(x.usd,x.value/143);
 assert.equal(x.try,x.value/2.77);
});
test('missing Turkish bid blocks mixed valuation, missing ask only hides TRY equivalent',()=>{
 assert.equal(evaluate(mixed,prices,143,2.77).value,null);
 assert.equal(evaluate(rows,prices,143).value,286500);
 assert.equal(evaluate(rows,prices,143).try,null);
 assert.equal(evaluate(liras,withTry,143,0).value,3416.875);
 assert.equal(evaluate(liras,withTry,143,0).try,null);
 assert.ok(!validPosition({asset:'TRY',qty:-1,unit:2.7}));
});
test('history before TRY support never reuses a current Turkish rate',()=>{
 const now=Date.now(),t=new Date(now-86400000).toISOString();
 assert.equal(movement(mixed,withTry,[{t,bids:prices}],1,now),null);
 const pct=movement(liras,withTry,[{t,bids:{TRY:2.5}}],1,now);
 assert.ok(Math.abs(pct-9.34)<1e-9);
});
const goldUSD={asset:'G21',qty:2,unit:95,currency:'USD'};
const cashTRY={asset:'USD',qty:100,unit:50,currency:'TRY'};
test('gold bought in USD is compared in original dollars at current ask',()=>{
 const v=evaluate([goldUSD],prices,143,2.77);
 assert.equal(v.cost,190);
 assert.equal(v.gain,28900/143-190);
 assert.equal(v.breakdown[0].currency,'USD');
 assert.equal(evaluate([goldUSD],prices,150,2.77).cost,190);
});
test('TRY-denominated cost of a dollar holding uses TRY ask, not bid',()=>{
 const v=evaluate([cashTRY],withTry,143,2.77);
 assert.equal(v.cost,5000);
 assert.ok(Math.abs(v.gain-(14200/2.77-5000))<1e-9);
 assert.equal(v.breakdown[0].currency,'TRY');
});
test('same currency has no imaginary spread',()=>{
 const v=evaluate([{asset:'USD',qty:100,unit:1,currency:'USD'}],prices,143,2.77);
 assert.equal(v.gain,0);assert.equal(v.breakdown[0].proceeds,100);
});
test('legacy records default to new SYP and old SYP costs retain their original unit',()=>{
 const old={asset:'USD',qty:10,unit:14000,currency:'SYP_OLD'};
 const v=evaluate([old],prices,143);
 assert.equal(v.cost,140000);assert.equal(v.gain,2000);
 const together=evaluate([old,...rows],prices,143);
 assert.equal(together.cost,281400);assert.equal(together.gain,6520);
 assert.ok(!validPosition({...old,currency:'BAD'}));
});
test('foreign costs stay in separate groups, with no fictitious mixed profit',()=>{
 const v=evaluate([...rows,goldUSD,cashTRY,goldUSD],prices,143,2.77);
 assert.equal(v.cost,null);assert.equal(v.gain,null);
 assert.deepEqual(v.breakdown.map(g=>[g.currency,g.cost]),[['SYP',280000],['USD',380],['TRY',5000]]);
 assert.equal(v.value,286500+57800+14200);
});
test('absent TRY quote only suspends the affected profit, never drops stored cost',()=>{
 const v=evaluate([goldUSD,cashTRY],prices,143,null);
 assert.ok(v.breakdown[0].gain>0);
 assert.equal(v.breakdown[1].gain,null);
 assert.equal(v.breakdown[1].cost,5000);
 assert.equal(v.value,43100);
});
