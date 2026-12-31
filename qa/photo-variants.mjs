import fs from 'node:fs';
import sharp from '../app/node_modules/sharp/lib/index.js';
import jpeg from '../worker/node_modules/jpeg-js/index.js';
import {readLira} from '../worker/src/reader.js';
import assert from 'node:assert/strict';
const summary={};
for(const f of fs.readdirSync('../samples').filter(x=>/^(usd|gold)\d+\.jpg$/.test(x))){
 const kind=f.startsWith('usd')?'usd':'gold', bytes=fs.readFileSync('../samples/'+f);
 const orig=jpeg.decode(bytes,{useTArray:true});
 const expected=readLira(orig,kind);assert.ok(expected);
 for(const factor of [2,1.5,1.25,.9,'move']){
   const source=sharp(bytes);
   if(factor==='move')source.extract({top:0,left:0,width:orig.width,height:orig.height-14}).extend({top:14,bottom:0,left:0,right:0});
   else source.resize(Math.round(orig.width*factor));
   const buf=await source.jpeg({quality:92}).toBuffer();
   const pic=jpeg.decode(buf,{useTArray:true});
   const r=readLira(pic,kind);const row=summary[factor]??={accepted:0,rejected:0};
   if(r){assert.deepEqual(r,expected,f);row.accepted++}else row.rejected++;
 }
}
console.log(summary);
assert.ok(summary['2'].accepted>10);
