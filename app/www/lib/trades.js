import {validPosition,costCurrency} from './portfolio.js';
import {normalizeDigits,parseAmount} from './parser.js';

export function parseEntry(input,choice){
 const s=String(input).trim();
 // Arabic thousands/decimal marks are explicit. A lone western separator isn't.
 if(!/[٬٫]/.test(s)&&/^[1-9]\d{0,2}[.,،]\d{3}$/.test(normalizeDigits(s))){
   const n=normalizeDigits(s);
   const candidates=[Number(n.replace(/[.,،]/,'')),Number(n.replace(/[,،]/,'.'))];
   if(![0,1].includes(choice))return {candidates,number:NaN};
   return {candidates,number:candidates[choice]};
 }
 return {number:parseAmount(s)};
}
export const today=()=>new Date(Date.now()+10800000).toISOString().slice(0,10);
const dateOk=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&d<=today()&&
 Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const qty=n=>Math.round(n*1e8)/1e8;
export function recordSale(data,index,amount,unit,date){
 const row=data.rows[index];
 if(!row||!validPosition(row)||!Number.isFinite(amount)||amount<=0||amount>row.qty||
    !Number.isFinite(unit)||unit<=0||!validPosition({...row,qty:amount,unit})||
    !dateOk(date)||date<row.date||Math.abs(amount-qty(amount))>1e-10)throw Error('تحقّق من تاريخ البيع والكمية والسعر');
 const sale={...row,qty:amount,soldUnit:unit,soldAt:date,currency:costCurrency(row)};
 const rows=data.rows.slice(),left=qty(row.qty-amount);
 if(left>0)rows[index]={...row,qty:left};else rows.splice(index,1);
 return {rows,sales:[sale,...data.sales]};
}
export function realized(sales){
 const totals=new Map();
 for(const s of sales){
  const c=costCurrency(s);
  totals.set(c,(totals.get(c)||0)+s.qty*(s.soldUnit-s.unit));
 }
 return [...totals];
}
export function validateBook(raw){
 const data=Array.isArray(raw)?{rows:raw,sales:[]}:raw;
 if(!data||!Array.isArray(data.rows)||!Array.isArray(data.sales)||data.rows.length+data.sales.length>6000)throw Error('ملف المحفظة غير صالح');
 const read=(p,sold)=>{
   if(!validPosition(p)||!dateOk(p.date)||typeof p.asset!=='string'||typeof costCurrency(p)!=='string')throw Error('عملية غير صالحة');
   const clean={asset:p.asset,qty:p.qty,unit:p.unit,date:p.date,currency:costCurrency(p)};
   if(sold){
     if(!dateOk(p.soldAt)||p.soldAt<p.date||!validPosition({...p,unit:p.soldUnit}))throw Error('عملية بيع غير صالحة');
     Object.assign(clean,{soldAt:p.soldAt,soldUnit:p.soldUnit});
   }
   return clean;
 };
 return {rows:data.rows.map(p=>read(p,false)),sales:data.sales.map(p=>read(p,true))};
}
export function valuationWarning(r,rows,online,now=Date.now()){
 if(!rows.length)return '';
 if(!online||!r||r.stale_fallback)return 'تقييم مؤقت على آخر أسعار محفوظة';
 if(r.source_kind==='manual')return 'تقييم مؤقت بسعر يدوي';
 const keys=new Set(['usd_syp']);
 for(const p of rows){
   if(p.asset.startsWith('G'))keys.add('gold_'+p.asset.slice(1));
   if(p.asset==='TRY'||costCurrency(p)==='TRY')keys.add('try_syp');
 }
 const why=new Set();
 if(r.disagree)why.add('اختلاف المصادر');
 for(const key of keys){
   const gold=key.startsWith('gold_');
   const q=r.quotes?.[key]||(gold?r.quotes?.gold:null);
   const age=now-Date.parse(q?.post_time||(gold?r.gold?.post_time:r.post_time));
   if(!Number.isFinite(age)||age>=14400000||age< -300000||q?.status==='stale')why.add('نشرة قديمة أو وقت غير متاح');
   if(q?.status==='conflict')why.add('اختلاف المصادر');
   if(q?.status==='cached')why.add('سعر محفوظ');
   if(q?.status==='derived')why.add('سعر محسوب');
 }
 return why.size?'تقييم مؤقت · '+[...why].join(' · '):'';
}
