import fs from 'node:fs';
import assert from 'node:assert/strict';
import sharp from '../app/node_modules/sharp/lib/index.js';
import jpeg from '../worker/node_modules/jpeg-js/index.js';
import {readPhotos,identifyPhoto} from '../worker/src/bulletin.js';
import {readLira} from '../worker/src/reader.js';
const summary={};
for(const f of fs.readdirSync('../samples').filter(x=>/^(usd|gold)\d+\.jpg$/.test(x))){
 const kind=f.startsWith('usd')?'usd':'gold', bytes=fs.readFileSync('../samples/'+f);
 const orig=jpeg.decode(bytes,{useTArray:true});
 const expected=readLira(orig,kind);assert.ok(expected);
 assert.equal(identifyPhoto(orig)?.kind,kind);
 const html='<div class="tgme_widget_message_wrap"><div data-post="syp2day/42"><a class="tgme_widget_message_photo_wrap" style="background-image:url(https://cdn1.telesco.pe/n.jpg)"></a><time datetime="'+new Date().toISOString()+'"></time></div></div>';
 const [inferred]=await readPhotos(html,async()=>orig);
 assert.equal(inferred.kind,kind);assert.ok(inferred.result.image_id==='42');
 for(const variant of ['tall','padded','resized','shifted','compact']){
   const src=sharp(bytes);
   if(variant==='tall')src.extend({top:496,bottom:480,left:0,right:0,background:'#171717'});
   if(variant==='padded')src.extend({top:150,bottom:210,left:53,right:37,background:'#fafafa'});
   if(variant==='resized')src.resize(1080).extend({top:280,bottom:350,left:42,right:42,background:'#111'});
   if(variant==='shifted')src.extract({top:0,left:0,width:orig.width,height:orig.height-46}).extend({top:46,bottom:0,left:0,right:0});
   if(variant==='compact')src.resize(Math.round(orig.width*.9));
   const pic=jpeg.decode(await src.jpeg({quality:92}).toBuffer(),{useTArray:true});
   const val=readLira(pic,kind);const row=summary[variant]??={accepted:0,rejected:0};
   if(val){assert.deepEqual(val,expected,f);row.accepted++}else{console.log('rejected',variant,f);row.rejected++}
 }
}
console.log(summary);
assert.ok(summary.tall.accepted>=18 && summary.padded.accepted>=18 && summary.shifted.accepted>=18);
