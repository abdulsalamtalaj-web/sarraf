import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import * as esbuild from '../worker/node_modules/esbuild/lib/main.js';
import sharp from '../app/node_modules/sharp/lib/index.js';

const dir='docs/app/', src='app/www/', site='https://abdulsalamtalaj-web.github.io/sarraf/app/';
const root='https://raw.githubusercontent.com/abdulsalamtalaj-web/sarraf/web-market/';
const read=p=>fs.readFileSync(p,'utf8');
const out=(name,b)=>fs.writeFileSync(dir+name,b);
const digest=b=>createHash('sha256').update(b).digest('hex').slice(0,12);
function cut(s,left,right,body=''){
 const a=s.indexOf(left),b=s.indexOf(right,a+left.length);
 if(a<0||b<0)throw Error(left);
 return s.slice(0,a)+body+s.slice(b);
}
fs.mkdirSync(dir,{recursive:true});
for(const d of ['fonts','img'])fs.cpSync(src+d,dir+d,{recursive:true});
for(const n of [180,192,512])out('app'+n+'.png',await sharp('app/assets/icon-only.png').resize(n,n).flatten({background:'#06513e'}).png({palette:true,quality:95}).toBuffer());
const manifest=JSON.parse(read('qa/manifest.webmanifest'));
Object.assign(manifest,{id:'./',name:'صرّاف',start_url:'./',scope:'./',background_color:'#06291e'});
for(const i of manifest.icons)i.src=i.src.slice(1);
out('manifest.webmanifest',JSON.stringify(manifest));
out('privacy.html',read('qa/pages-privacy.html'));
const context={window:{}};
vm.runInNewContext(read(src+'config.js'),context);
const cfg=context.window.APP_CONFIG;
if(cfg.LOCAL_GATE||cfg.PRIVATE_PREVIEW)throw Error('Unexpected configuration');
Object.assign(cfg,{PUBLIC_WEB:true,LIVE_URL:'',API_URL:root+'rates.json',HISTORY_URL:root+'history.json',VERSION_URL:'',TIPS_URL:'../tips.json',DOWNLOAD_URL:site,REFRESH_SECONDS:120,STALE_MINUTES:20});
let js=read(src+'app.js');
js=cut(js,'function apiUrl()', 'function channels()', 'function apiUrl(){return CFG.API_URL}\n');
js=cut(js,'function workerPath(path)','function contentUrl()', "function workerPath(p){return p==='/history'?CFG.HISTORY_URL:''}\n");
js=cut(js,'let devTaps =','let currentWeeklyKey');
js=cut(js,"$('appVersion').addEventListener","$('notifyEnabled').addEventListener");
js=cut(js,'let unlockedUntil=','function allAlerts()');
js=cut(js,"$('gateForm').onsubmit","$('closeMarket').onclick");
js=cut(js,"$('recover44').onclick","$('urgent44').checked");
js=js.replace("openSettingsGroup('notifySection')","openSettingsGroup('watchCard')");
js=js.replace(/^.*(?:if\(unlocked\(\)\)showAudit|\$\('(?:sourceSection|apiUrl|channels)'\)|if\(CFG.WEB_PREVIEW\)setupPush).*$/gm,'')
 .replace("register('/sw.js')","register('./sw.js',{scope:'./',updateViaCache:'none'})")
 .replace("icon:'/app192.png'","icon:'./app192.png'")
 .replace('فحص كل 30 ثانية والصفحة مفتوحة.','فحص الملف كل 30 ثانية والصفحة مفتوحة. جمع الأسعار دوري وقد يتأخر.')
 .replace('return d;\n}\nasync function fetchDirect',`const lag = Date.now()-Date.parse(d.fetched);
  if(!Number.isFinite(lag)||lag < -300000)throw Error('Invalid timestamp');
  if(lag>1200000)d.stale_fallback=true;
  return d;
}
async function fetchDirect`)
 .replace('state.lastOkAt = (streaming || data.stale_fallback) && data.fetched ?', 'state.lastOkAt = data.fetched ?')
 .replace("else if(state.rates?.stale_fallback)msg=", "else if(state.rates?.stale_fallback&&postAgeH<4)msg=")
 .replace("state.rates?'بلا اتصال · آخر سعر محفوظ':'اتصل بالإنترنت لتحميل الأسعار.'","state.rates?'آخر سعر محفوظ':'تعذّر تحميل الأسعار. اضغط للتحديث.'")
 .replace("!connected ? 'بلا نت'","!connected ? (state.rates?'محفوظ':'تحديث')")
 .replace('if (state.rates && data.stale_fallback && !(Date.parse(data.post_time) > Date.parse(state.rates.post_time)))','if(state.rates && data.stale_fallback && Date.parse(data.fetched)<Date.parse(state.rates.fetched))');
if(!js.includes('Invalid timestamp')||js.includes('openGate('))throw Error('Review client changes');
const wallet=cut(read(src+'lib/wallet.js'),' async function remote(', " $('share44').onclick").replace(/^.*if\(\['push','pull','drop'\].*$/m,'').replace("else if(action==='export')","if(action==='export')");
const bundle=await esbuild.build({stdin:{contents:js,resolveDir:src},plugins:[{name:'wallet-files-only',setup(b){b.onLoad({filter:/\/lib\/wallet\.js$/},()=>({contents:wallet,resolveDir:src+'lib'}))}}],bundle:true,format:'esm',target:'safari15',charset:'utf8',write:false,minify:true});
const code='window.APP_CONFIG='+JSON.stringify(cfg)+';\n'+bundle.outputFiles[0].text;
const style=read(src+'style.css')+'\n#notifySection{display:none!important}#appleShortcut{width:100%}';
out('app.js',code);out('style.css',style);
let html=read(src+'index.html');
html=cut(html,'<details class="card setting-group" name="sarraf-settings" id="sourceSection"', '</main>');
html=cut(html,'<div id="syncSite44"', '<p>للنقل');
html=cut(html,'<dialog id="unlock"', '<dialog id="appleGuide"','<script type="module" src="app.js?v='+digest(code)+'"></script>\n');
html=cut(html,'<button type="button" id="recover44"', '</button>','').replace('</h1></button>','</h1>');
html=html.replace('الوصول خاص بحسابك. قد تحتاج لتسجيل الدخول من الأيقونة الجديدة.','إذا عندك محفظة بالمتصفّح، احفظ ملفاً مشفّراً قبل الانتقال للأيقونة.').replace('href="style.css"','href="style.css?v='+digest(style)+'"')
.replace('</head>',`<meta name="description" content="صرّاف لأسعار العملات والذهب في سوريا، مع محوّل العملات ومحفظتك على جهازك.">
<link rel="canonical" href="${site}"><meta property="og:title" content="صرّاف | العملات والذهب في سوريا">
<meta property="og:image" content="${site}app512.png"><meta property="og:url" content="${site}">
<link rel="manifest" href="./manifest.webmanifest"><link rel="apple-touch-icon" sizes="180x180" href="./app180.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="صرّاف">
<meta name="apple-mobile-web-app-status-bar-style" content="default"></head>`);
out('index.html',html.replace(/<!--[\s\S]*?-->/g,''));
const files=fs.readdirSync(dir,{recursive:true}).filter(p=>p!=='sw.js'&&fs.statSync(dir+p).isFile()).sort();
for(const f of files.filter(f=>/\.(js|html|css|webmanifest)$/.test(f)))if(/chatgpt|openai|LOCAL_GATE|vault44|\/admin\b|تجربة خاصة|QA34|compat43/i.test(read(dir+f)))throw Error('Private reference '+f);
const version=digest(files.map(f=>f+digest(fs.readFileSync(dir+f))).join());
out('sw.js',read('qa/pages-sw.js').replace('REVISION',JSON.stringify(version)).replace('ASSETS',JSON.stringify(files.map(x=>x==='index.html'?'./':x))));
console.log(version,files.length);
