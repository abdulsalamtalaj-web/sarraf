// Sell holdings at bid. Buying another currency with the proceeds uses its ask.
export const assets={USD:'دولار أمريكي',TRY:'ليرة تركية',G24:'غرام ذهب 24',G21:'غرام ذهب 21',G18:'غرام ذهب 18'};
export function balances(positions){
 const cash={USD:0,TRY:0};
 for(const {asset,qty} of positions)if(Object.hasOwn(cash,asset))cash[asset]+=qty;
 return cash;
}
export function bids(r){
 const out={USD:r?.usd_syp?.buy,TRY:r?.try_syp?.buy,directUSD:{}};
 for(const k of [24,21,18]){
  const g=r?.gold;
  if(g?.units?.[k]==='usd'&&g.usd_buy?.[k]>0)out.directUSD['G'+k]=g.usd_buy[k];
  out['G'+k]=g?.syp_buy?.[k]??(g?.usd_buy?.[k]?g.usd_buy[k]*out.USD:null);
 }
 return out;
}
const positive=n=>Number.isFinite(n)&&n>0;
// Before 4.1.2, the saved unit was always normalized to new Syrian pounds.
export const costCurrency=p=>p.currency===undefined?'SYP':p.currency;
export const validPosition=p=>p&&Object.hasOwn(assets,p.asset)&&positive(p.qty)&&positive(p.unit)&&
  ['SYP','SYP_OLD','USD','TRY'].includes(costCurrency(p))&&
  p.unit*p.qty<=Number.MAX_SAFE_INTEGER/100&&p.qty<=1e9&&p.unit<=1e10;
// Price one unit of the holding in the currency actually paid.
// Do not use a spread for a same-currency holding or infer an old exchange rate.
export function salePrice(asset,currency,prices,ask,tryAsk){
 if(asset===currency)return 1;
 if(currency==='USD'&&positive(prices.directUSD?.[asset]))return prices.directUSD[asset];
 const price=prices[asset];
 if(!positive(price))return null;
 if(currency==='SYP')return price;
 if(currency==='SYP_OLD')return price*100;
 const rate=currency==='USD'?ask:currency==='TRY'?tryAsk:null;
 return positive(rate)?price/rate:null;
}
function marketValue(positions,prices){
 if(!positions.length||!positions.every(p=>positive(prices[p.asset])))return null;
 return positions.reduce((sum,p)=>sum+p.qty*prices[p.asset],0);
}
export function evaluate(positions,prices,ask,tryAsk){
 if(!positions.length||!positions.every(validPosition))return null;
 const value=marketValue(positions,prices);
 const groups=new Map();
 const combineSyp=positions.some(p=>costCurrency(p)==='SYP');
 for(const p of positions){
   const original=costCurrency(p);
   const normalize=combineSyp&&original==='SYP_OLD';
   const currency=normalize?'SYP':original;
   const item=groups.get(currency)||{currency,cost:0,proceeds:0};
   item.cost+=p.qty*p.unit/(normalize?100:1);
   const unit=salePrice(p.asset,currency,prices,ask,tryAsk);
   item.proceeds=item.proceeds===null||unit===null?null:item.proceeds+p.qty*unit;
   groups.set(currency,item);
 }
 const breakdown=Array.from(groups.values(),g=>{
   const delta=g.proceeds===null?null:g.proceeds-g.cost;
   const gain=delta!==null&&Math.abs(delta)<1e-10?0:delta;
   return {...g,gain,percent:gain===null?null:gain*100/g.cost};
 });
 const single=breakdown.length===1?breakdown[0]:null;
 return {value,old:value===null?null:value*100,
   usd:value!==null&&positive(ask)?value/ask:null,try:value!==null&&positive(tryAsk)?value/tryAsk:null,
   breakdown,cost:single?.cost??null,gain:single?.gain??null,percent:single?.percent??null};
}
// Compare a constant basket. Don't mislabel a shorter range as a day or a month.
export function movement(positions,prices,history,days,now=Date.now()){
 const latest=marketValue(positions,prices);
 if(!latest)return null;
 const target=now-days*86400000;
 const rows=history.filter(r=>Date.parse(r.t)<=target&&target-Date.parse(r.t)<(days===1?4:24)*3600000)
   .sort((a,b)=>Date.parse(b.t)-Date.parse(a.t));
 for(const r of rows){
   const old=marketValue(positions,r.bids||{USD:r.usd_buy,TRY:r.try_buy});
   if(old)return (latest-old)*100/old;
 }
 return null;
}
