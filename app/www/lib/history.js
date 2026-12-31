import {bids} from './portfolio.js';
export const labels={usd:'الدولار',try:'التركي',eur:'اليورو',sar:'الريال السعودي',aed:'الدرهم الإماراتي',kwd:'الدينار الكويتي',jod:'الدينار الأردني',g24:'ذهب 24',g21:'ذهب 21',g18:'ذهب 18',lira:'الليرة الذهب'};
export function historyPoint(r){
 const g=r.gold,prices=bids(r),items={};
 for(const code of Object.keys(labels)){
   const gold=code.startsWith('g')||code==='lira',k=code==='lira'?code:code.slice(1),key=code+'_syp';
   const q=gold?(r.quotes?.['gold_'+k]||r.quotes?.gold):r.quotes?.[key];
   if(['conflict','cached','stale','manual'].includes(q?.status))continue;
   const p=gold?{buy:g?.syp_buy?.[k]??(g?.usd_buy?.[k]*r.usd_syp.buy),sell:g?.syp?.[k]??(g?.usd?.[k]*r.usd_syp.sell)}:r[key]||r.remit?.[key];
   if(!p||!(p.sell>0))continue;
   items[code]={t:q?.post_time||(gold?g?.post_time:r.post_time),buy:p.buy>0?p.buy:null,sell:p.sell,computed:(gold&&!g?.syp?.[k])||q?.status==='derived'||!!r.remit?.[key]};
 }
 const timestamps=Object.values(items).map(x=>Date.parse(x.t)).filter(Number.isFinite);
 const t=new Date(Math.max(Date.parse(r.post_time),...timestamps)).toISOString();
 for(const code of ['USD','TRY','G21','G18','G24'])if(!items[code.toLowerCase()])delete prices[code];
 return {t,items,bids:prices,usd_buy:r.usd_syp.buy,usd_sell:r.usd_syp.sell,g21_usd:g?.usd?.[21]??null,g21_syp:items.g21?.sell??null};
}
export function series(points,what,mode,days,now=Date.now()){
 const values=new Map(),since=now-days*86400000;
 for(const p of points){
   const item=p.items?.[what];
   if(p.items&&!item)continue;
   const t=Date.parse(item?.t||p.t);
   const v=item?item[mode]:what==='usd'?p['usd_'+mode]:what==='g21'&&mode==='sell'?p.g21_syp:null;
   if(t>=since&&t<=now+300000&&Number.isFinite(v)&&v>0)values.set(t,{t,v,computed:item?.computed});
 }
 const all=[...values.values()].sort((a,b)=>a.t-b.t);
 return all;
}

// One actual quote per instrument and publication time. Do not reconstruct gaps.
export function observations(old=[],point,now=Date.now()){
 const a=old.filter(x=>x[1]>=now-3*86400000&&x[1]<=now);
 for(const [code,p] of Object.entries(point?.items||{})){
   const t=Date.parse(p.t);
   if(p.computed||!(t<=now&&now-t<14400000))continue;
   const i=a.findIndex(x=>x[0]===code&&x[1]===t),row=[code,t,p.buy,p.sell];
   if(i<0)a.push(row);else a[i]=row;
 }
 return a.sort((x,y)=>x[1]-y[1]).slice(-6000);
}
export function dailyReport(ticks,coin,mode,offset=0,now=Date.now()){
 const day=t=>Math.floor((t+10800000)/86400000),values=new Map();
 for(const row of ticks){
   const [c,t]=row,v=row[mode==='sell'?3:2];
   if(c===coin&&day(t)===day(now)-offset&&t<=now&&v>0&&Number.isFinite(v))values.set(t,v);
 }
 const a=[...values].sort((a,b)=>a[0]-b[0]);
 if(!a.length)return null;
 const prices=a.map(x=>x[1]);
 return {count:a.length,first:a[0],last:a.at(-1),high:Math.max(...prices),low:Math.min(...prices)};
}
