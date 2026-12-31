import {glyphs} from './digits.js';
// Two Lira templates. Normalize the geometry, then verify both printed units.
// Each digit must match a prototype, including a second, independent reading of the old pounds.
const patterns=Object.fromEntries(Object.entries(glyphs).map(([group,digits])=>[group,digits.map(set=>set.map(s=>Float32Array.from(s,c=>parseInt(c,16)/15)))]));
const specs={
 U:[20,26,60,190,2,[0,21,43,76,97]],
 u:[7,9,65,110,1,[73,81,93,101,110]],
 G:[8,10,247,-222,1,[0,8,26,35,44,61,70]],
 g:[6,8,247,-124,1,[33,45,52,59,72,79,86]]
};
function luma(pic,x,y){
 const {data,width}=pic,i=(width*y+x)*4;
 return (77*data[i]+150*data[i+1]+29*data[i+2])/256;
}
function digits(pic,key,x,y){
 const [w,h,base,div,step,cols]=specs[key];
 const values=new Float32Array(w*h/(step*step));
 return cols.map(col=>{
  const scores=Array(10).fill(Infinity);
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    let k=0;
    for(let j=0;j<h;j+=step)for(let i=0;i<w;i+=step){
      let v=0;
      for(let a=0;a<step;a++)for(let b=0;b<step;b++)
        v+=Math.min(1,Math.max(0,(luma(pic,x+col+i+a+dx,y+j+b+dy)-base)/div));
      values[k++]=v/(step*step);
    }
    for(let d=0;d<10;d++)for(const ref of patterns[key][d]){
      let diff=0;
      for(let t=0;t<k;t++)diff+=(values[t]-ref[t])**2;
      scores[d]=Math.min(scores[d],diff/k+.001*(dx*dx+dy*dy));
    }
  }
  const [best,second]=scores.slice().sort((a,b)=>a-b);
  return {d:scores.indexOf(best),err:best,margin:second-best};
 });
}
function locate(pic,left,right,top,bottom,light){
 const test=(x,y)=>light?luma(pic,x,y)>180:luma(pic,x,y)<135;
 let x0=right,x1=left,y0=bottom,y1=top;
 for(let y=top;y<bottom;y++){
   let hits=0;
   for(let x=left;x<right;x++)if(test(x,y))hits++;
   if(hits>(light?13:12)){y0=Math.min(y,y0);y1=y;}
 }
 for(let x=left;x<right;x++)for(let y=y0;y<=y1;y++)if(test(x,y)){x0=Math.min(x,x0);x1=x;}
 return {x:x0,y:y0,w:x1-x0+1,h:y1-y0+1};
}
function readTemplate(pic,kind,trace,shift=0){
 if(!pic?.data||pic.width<640||pic.width>705||pic.data.length!==pic.width*pic.height*4)return null;
 const usd=kind==='usd',w=pic.width,h=pic.height;
 if(!['usd','gold'].includes(kind)||(usd?(h<600||h>680):(h<488||h>555)))return null;
 function row(x,y){
   const a=digits(pic,usd?'U':'G',x,y),b=digits(pic,usd?'u':'g',x,y+(usd?43:20));
   const text=arr=>arr.map(n=>n.d).join('');
   trace?.(a,b,x,y);
   if(text(a)!==text(b)||a.some(n=>n.err>.065||n.margin<.009)||b.some(n=>n.err>.065||n.margin<.004))return null;
   if(!usd&&!text(a).endsWith('00'))return null;
   return Number(text(a))/100;
 }
 if(usd){
  const a=locate(pic,w-151,w-5,218+shift,264+shift,true),b=locate(pic,w-319,w-163,218+shift,264+shift,true);
  if([a,b].some(r=>r.h<23||r.h>28||r.w<114||r.w>120)||Math.abs(a.y-b.y)>2||Math.abs(a.x-b.x-168)>2)return null;
  const buy=row(a.x,a.y),sell=row(b.x,b.y);
  if(!buy||!sell||buy<100||sell<buy||sell>buy*1.08)return null;
  return {usd_syp:{buy,sell}};
 }
 const a=locate(pic,240,351,225+shift,255+shift,false),b=locate(pic,100,205,225+shift,255+shift,false);
 if([a,b].some(r=>r.h<9||r.h>12||r.w<75||r.w>81)||Math.abs(a.y-b.y)>1||Math.abs(a.x-b.x-143)>2)return null;
 const gram={};
 for(const [i,k] of ['24','21','18'].entries()){
   const buy=row(a.x,a.y+67*i),sell=row(b.x,b.y+67*i);
   if(!buy||!sell||buy>sell||sell>buy*1.1||buy<10000||sell>99000)return null;
   gram[k]={buy,sell,cur:'syp'};
 }
 for(const side of ['buy','sell'])for(const k of [21,18]){
   if(Math.abs(gram[k][side]/gram[24][side]*24/k-1)>.065)return null;
 }
 return {gram};
}

// Work on the price bands only. Retain the original rejection thresholds.
// A changed aspect ratio, clipped price or unrecognized grid fails closed.
function grid(pic,kind,trace){
 if(!['usd','gold'].includes(kind)||!pic?.data)return null;
 const {width:w,height:h,data}=pic,[tw,th]=kind==='usd'?[672,638]:[676,521];
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<tw*.80||w>1720||h<400||h>1600||
    data.length!==4*w*h||Math.abs(h/w-th/tw)>.055)return null;
 const sizes=Math.abs(w-tw)<=25?[w]:[...new Set([2,1.5,1.25,.9,.8,1.75,1.2,1.1,1.6].map(f=>Math.round(w/f)).filter(x=>Math.abs(x-tw)<=17).concat([tw,tw-5,tw+5]))];
 for(const width of sizes){
  const targetH=Math.round(h*width/w);
  const val=resizeAndRead(pic,kind,width,targetH,trace);
  if(val)return val;
 }
 return null;
}
function resizeAndRead(pic,kind,tw,th,trace){
 const {width:w,height:h}=pic;
 const normalized=w===tw&&h===th?pic:{width:tw,height:th,data:new Uint8ClampedArray(tw*th*4)};
 if(normalized!==pic){
   const out=normalized.data;
   for(let j=148;j<Math.min(th,474);j++)for(let i=0;i<tw;i++){
     const a=Math.max(0,(i+.5)*w/tw-.5),b=(j+.5)*h/th-.5,x=Math.floor(a),y=Math.floor(b);
     const f=a-x,g=b-y,x2=Math.min(x+1,w-1),n=(tw*j+i)*4;
     const v=(1-g)*((1-f)*luma(pic,x,y)+f*luma(pic,x2,y))+g*((1-f)*luma(pic,x,y+1)+f*luma(pic,x2,y+1));
     out[n]=out[n+1]=out[n+2]=v;
   }
 }
 for(const dy of [0,-12,12,-24,24,-36,36,-48,48,-60,60]){
   const parsed=readTemplate(normalized,kind,trace,dy);
   if(parsed)return parsed;
 }
 return null;
}

// Detect the large blue panel or orange header inside an iPhone screenshot.
// Geometry can change, but both prices and both printed denominations must agree.
function panel(pic,kind){
 const {width:w,height:h,data:d}=pic,usd=kind==='usd';
 const floor=Math.max(485,Math.floor(w*.56));
 let longest=0,left=0,top=h,last=-1,rows=0;
 for(let y=0;y<h;y+=3){
   let from=0,begin=0,span=0;
   for(let i=y*w*4,x=0;x<w;x++,i+=4){
     const r=d[i],g=d[i+1],b=d[i+2];
     const match=d[i+3]>220 && (usd?b>65&&b<218&&b-g>21&&g-r>12&&r<95:
       r>175&&g>73&&g<214&&r-g>32&&g-b>45&&b<115);
     if(!match)from=x+1;
     else if(x-from+1>span){span=x-from+1;begin=from}
   }
   if(span<floor)continue;
   if(last>=0&&y-last>Math.max(120,w*.39))break;
   rows++;top=Math.min(top,y);last=y;
   if(span>longest){longest=span;left=begin}
 }
 if(rows<4||longest<floor)return null;
 const scale=longest/(usd?672:642);
 const x0=Math.max(0,left-(usd?0:Math.round(16*scale)));
 const y0=Math.max(0,top-(usd?0:Math.round(62*scale)));
 const width=Math.min(w-x0,longest+(usd?0:Math.round(34*scale)));
 const height=Math.round(width*(usd?638/672:521/676));
 if(width<528||width>1720||height>1600||h-y0<height*(usd?.57:.86))return null;
 if(!x0&&!y0&&width===w&&Math.abs(h-height)<18)return null;
 const data=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height&&y+y0<h;y++){
   const i=((y+y0)*w+x0)*4;
   data.set(d.subarray(i,i+width*4),y*width*4);
 }
 return {data,width,height};
}
export function readLira(pic,kind,trace){
 if(!['usd','gold'].includes(kind)||!pic?.data)return null;
 const {width:w,height:h,data}=pic;
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<528||w>1720||h<350||h>3600||
    data.length!==4*w*h||typeof data.subarray!=='function')return null;
 const direct=grid(pic,kind,trace);
 if(direct)return direct;
 const region=panel(pic,kind);
 return region?grid(region,kind,trace):null;
}
