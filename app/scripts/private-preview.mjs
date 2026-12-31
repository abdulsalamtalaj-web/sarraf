// Stages a separate debug install. Run after cap sync, before gradle -PprivatePreview.
// Only an offline verifier goes into the private build. Never put server secrets in www.
import { readFileSync,writeFileSync } from 'node:fs';
import { randomBytes,pbkdf2Sync } from 'node:crypto';
const pass=readFileSync(0,'utf8').trimEnd();
if(pass.length<8) throw Error('Missing local preview password');
const salt=randomBytes(16), rounds=600000;
const key={salt:salt.toString('hex'),hash:pbkdf2Sync(pass,salt,rounds,32,'sha256').toString('hex'),rounds};
const ios=process.argv.includes('--ios');
const root=ios?'ios/App/App/':'android/app/src/main/assets/';
const config=JSON.parse(readFileSync(root+'capacitor.config.json'));
config.appId=ios?'com.liraconverter.app.qa42.preview':'com.liraconverter.app.qa44.rc34';
config.loggingBehavior='none';
config.appName='صرّاف 4.4 تجريبي';
writeFileSync(root+'capacitor.config.json',JSON.stringify(config));
const path=root+'public/config.js';
const staged=readFileSync('www/config.js','utf8')+'\nObject.assign(window.APP_CONFIG,'+JSON.stringify({
  PRIVATE_PREVIEW:true,LOCAL_GATE:key,APP_VERSION:'4.4 QA',LIVE_URL:'',API_URL:'',UPDATE_URL:'',VERSION_URL:''
})+');\n';
writeFileSync(path,staged);
