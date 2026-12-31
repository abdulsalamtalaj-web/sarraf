import fs from 'node:fs';
import {buildRates,DEFAULTS,preserveGold} from '../worker/src/rates.js';
import {sourceURL} from '../worker/src/parser.js';
import {readMarketPhotos} from '../worker/src/photos.js';
import {historyPoint,observations} from '../app/www/lib/history.js';

const dir=process.argv[2];
if(!dir) throw Error('Market output directory required');
const read=name=>fs.existsSync(dir+'/'+name)?JSON.parse(fs.readFileSync(dir+'/'+name)):null;
const save=(name,value)=>fs.writeFileSync(dir+'/'+name,JSON.stringify(value)+'\n');
const previous=read('rates.json');
const now=Date.now();
async function get(url,kind='text'){
 for(let i=0;i<2;i++){
  try{
   const res=await fetch(url,{signal:AbortSignal.timeout(9500),headers:{'Accept-Language':'ar,en','User-Agent':'Mozilla/5.0 (compatible; Sarraf/4.4)'}});
   if(!res.ok)throw Error('HTTP '+res.status);
   return await res[kind]();
  }catch(e){if(i)throw e;}
 }
}
const next=await buildRates(DEFAULTS.CHANNELS,ch=>get(sourceURL(ch)),async()=>{
 const fx=await get(DEFAULTS.FX_API,'json');
 if(!fx.rates?.TRY)throw Error('No FX');
 return fx.rates;
},{last:previous,readPhotos:readMarketPhotos});
for(const r of next.sources_tried||[])console.log(r.channel,!!r.ok,r.photos?.length||0);
const t=Date.parse(next.post_time);
if(next.error||!t||t>now+300000||t<Date.parse(previous?.post_time)||next.parser_v!==3||next.source_kind==='manual')throw Error('No valid non-regressing update');
const {buy,sell}=next.usd_syp;
if(!Number.isFinite(buy)||!Number.isFinite(sell)||buy<50||sell<buy||sell>2000)throw Error('Invalid USD');
preserveGold(next,previous);
delete next.sources_tried;
delete next.rejected;
if(!next.remit&&previous?.remit&&now-Date.parse(previous.fetched)<86400000&&JSON.stringify(next.usd_syp)===JSON.stringify(previous.usd_syp))next.remit=previous.remit;
const equal=previous&&JSON.stringify({...next,fetched:null})===JSON.stringify({...previous,fetched:null});
if(!equal||now-t<14400000&&now-Date.parse(previous.fetched)>=900000)save('rates.json',next);
if(!next.disagree){
 const point=historyPoint(next);
 if(Object.keys(point.items).length){
  const history=read('history.json')||{points:[],daily:[]};
  const hour=p=>Math.floor(Date.parse(p.t)/3600000);
  const points=history.points.filter(p=>hour(p)!==hour(point)&&Date.parse(p.t)>now-366*86400000);
  points.push(point);
  save('history.json',{points:points.slice(-8784),daily:observations(history.daily,point,now)});
 }
}
console.log('Web market verified',next.post_time,!!next.try_syp,!!next.gold);
