#!/usr/bin/env bash
set -euo pipefail
apk=${1:?candidate APK}
previous=${2:?installed release APK}
digest=46daa040e1a87961847ea2dae44b9aee244a44541b58cbda506c4c978105a25a
for f in "$previous" "$apk";do
  cert=$(apksigner verify --print-certs "$f" | awk '/certificate SHA-256 digest:/{print $NF}')
  [[ "$cert" == "$digest" ]] || { echo 'Production signer mismatch' >&2;exit 1; }
  info=$(aapt dump badging "$f")
  [[ "$info" == "package: name='com.liraconverter.app' versionCode="* ]]
  [[ "$info" != *application-debuggable* ]]
  if [[ "$f" == "$previous" ]];then
    [[ "$info" == *"versionCode='23' versionName='3.3.13'"* ]]
  else
    [[ "$info" == *"versionCode='34' versionName='4.4'"* ]]
  fi
done
python3 - "$apk" "$previous" <<'PY'
import sys,zipfile,json,hashlib,pathlib,datetime
apk,old=map(pathlib.Path,sys.argv[1:])
with zipfile.ZipFile(apk) as z:
 assert z.testzip() is None
 cfg=z.read('assets/public/config.js').decode()
 assert "APP_VERSION: '4.4'" in cfg
 assert not any(k in cfg for k in ['PRIVATE_PREVIEW','WEB_PREVIEW','LOCAL_GATE','.chatgpt.site'])
 assert json.loads(z.read('assets/capacitor.config.json'))['appId']=='com.liraconverter.app'
with zipfile.ZipFile(old) as z:
 assert b'/sarraf/releases/download/v[0-9]+[.][0-9]+[.][0-9]+/sarraf[.]apk' in z.read('classes.dex')
out=apk.with_name('version.candidate.json')
assert out!=apk and out!=old
out.write_text(json.dumps(dict(versionCode=34,versionName='4.4',
 apkUrl='https://github.com/abdulsalamtalaj-web/sarraf/releases/download/v4.4.0/sarraf.apk',
 sha256=hashlib.sha256(apk.read_bytes()).hexdigest(),
 notes='تحسين دقة أسعار العملات والذهب وتنظيم الإعدادات وتطوير المحفظة والتنبيهات',
 date=datetime.datetime.now(datetime.timezone.utc).isoformat()),ensure_ascii=False,indent=2)+'\n')
print('Verified APK and candidate metadata. No release published.')
PY
