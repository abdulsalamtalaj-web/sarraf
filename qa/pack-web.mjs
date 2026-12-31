import * as esbuild from '../worker/node_modules/esbuild/lib/main.js';
import fs from 'node:fs';
import path from 'node:path';
const dest=path.resolve(process.argv[2]||'../web/worker/index.js');
const production=process.argv[3]==='--public';
if(production && !process.argv[2])throw Error('Set a separate release output path');
const root='app/www';
import sharp from '../app/node_modules/sharp/lib/index.js';
const assets={};
const types={html:'text/html; charset=utf-8',js:'application/javascript; charset=utf-8',json:'application/json',css:'text/css; charset=utf-8',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
function put(name,body,ext=name.split('.').at(-1)){
  assets['/'+name]=[types[ext],Buffer.from(body).toString('base64')];
}
for(const p of fs.readdirSync(root,{recursive:true})){
  if(p.startsWith('runners')||p.startsWith('lib')||!fs.statSync(root+'/'+p).isFile()||p==='app.js')continue;
  let body=fs.readFileSync(root+'/'+p);
  if(p==='config.js' && production)body=body.toString()+"\nObject.assign(window.APP_CONFIG,{PUBLIC_WEB:true,LIVE_URL:'',API_URL:location.origin+'/rates',VERSION_URL:'',APP_VERSION:'4.4',TIPS_URL:location.origin+'/tips.json'});";
  else if(p==='config.js')body=body.toString()+"\nObject.assign(window.APP_CONFIG,{PRIVATE_PREVIEW:true,WEB_PREVIEW:true,LIVE_URL:'',API_URL:location.origin+'/rates',VERSION_URL:'',APP_VERSION:'4.4 QA',TIPS_URL:location.origin+'/tips.json'});";
  if(p==='index.html')body=body.toString().replace('</head>','<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/app180.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="صرّاف"><meta name="apple-mobile-web-app-status-bar-style" content="default"></head>');
  put(p,body);
}
types.webmanifest='application/manifest+json; charset=utf-8';
for(const n of [180,192,512])put('app'+n+'.png',await sharp('app/assets/icon-only.png').resize(n,n).flatten({background:'#ffffff'}).png().toBuffer());
for(const p of ['manifest.webmanifest','sw.js'])put(p,fs.readFileSync('qa/'+p));
if(production){
  const manifest=JSON.parse(fs.readFileSync('qa/manifest.webmanifest','utf8'));
  manifest.name='صرّاف';put('manifest.webmanifest',JSON.stringify(manifest));
}else put('admin',fs.readFileSync('qa/admin.html'),'html');
put('tips.json',fs.readFileSync('docs/tips.json'));
const client=await esbuild.build({entryPoints:['app/www/app.js'],bundle:true,format:'esm',write:false,minify:true});
put('app.js',client.outputFiles[0].contents);
const server=await esbuild.build({entryPoints:['qa/web-server.js'],bundle:true,format:'esm',write:false,define:{PUBLIC_SITE:String(production)},external:['./assets.js']});
fs.writeFileSync(dest,'const assets='+JSON.stringify(assets)+';\n'+server.outputFiles[0].text.replace(/import \{ assets \} from "\.\/assets.js";/,''));
