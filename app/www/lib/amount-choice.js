import {parseEntry} from './trades.js';
export function exact(n){
 if(n==null)return '';
 const t=String(n);
 return parseEntry(t).candidates?t+'0':t;
}
export function entry(input){
 return parseEntry(input.value).number;
}
export function bindAmounts(ids){
 for(const id of ids){
   const input=document.getElementById(id);
   if(!input)continue;
   const panel=document.createElement('div');panel.className='amount-choices';panel.hidden=true;
   const holder=input.closest('label')||input.parentElement;
   holder.after(panel);
   input.addEventListener('input',()=>{
     panel.replaceChildren();panel.hidden=true;
     const {candidates}=parseEntry(input.value);
     if(!candidates||Number.isFinite(entry(input)))return;
     panel.hidden=false;panel.textContent='أي مبلغ تقصد؟';
     for(const n of candidates){
       const b=document.createElement('button');b.type='button';b.className='ghost';b.dir='ltr';b.textContent=String(n);
       b.onclick=()=>{
         input.value=exact(n);
         input.dispatchEvent(new Event('input',{bubbles:true}));
         input.dispatchEvent(new Event('change',{bubbles:true}));
       };
       panel.append(b);
     }
   },{capture:true});
   input.form?.addEventListener('reset',()=>{panel.hidden=true});
 }
}
