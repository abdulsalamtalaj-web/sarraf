import fs from 'node:fs';
import jpeg from '../worker/node_modules/jpeg-js/index.js';
import {readOriented,quarterTurn} from '../worker/src/bulletin.js';
import assert from 'node:assert/strict';
let n=0;
for(const f of fs.readdirSync('../samples').filter(f=>/^(gold|usd)\d+.jpg$/.test(f))){
 let pic=jpeg.decode(fs.readFileSync('../samples/'+f),{useTArray:true});
 const expected=readOriented(pic);assert.equal(expected?.kind,f.startsWith('usd')?'usd':'gold');
 if(f==='usd18628.jpg')assert.deepEqual(expected.found.usd_syp,{buy:142,sell:142.75});
 if(f==='gold18629.jpg')assert.deepEqual([24,21,18].flatMap(k=>[expected.found.gram[k].buy,expected.found.gram[k].sell]),[16500,16800,14300,14600,12200,12500]);
 for(let i=1;i<4;i++){
   pic=quarterTurn(pic);assert.deepEqual(readOriented(pic),expected,f+' rotation '+i);n++;
 }
}
assert.ok(n>=66);console.log('Rotation matches:',n);
