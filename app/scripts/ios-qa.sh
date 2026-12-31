#!/usr/bin/env bash
# Private builds only. Never upload, publish or edit an Apple developer account.
set -euo pipefail
cd "$(dirname "$0")/.."
mode="${1:-simulator}"
case "$mode" in simulator|device|archive) ;; *) echo 'Use simulator, device or archive.' >&2; exit 2;; esac
if [[ "$(uname -s)" != Darwin ]]; then echo 'Xcode on macOS is required for iOS builds.' >&2; exit 2; fi
for exe in xcodebuild node npm pod; do command -v "$exe" >/dev/null || { echo "Missing $exe" >&2; exit 2; }; done
if [[ "$mode" != simulator && -z "${DEVELOPMENT_TEAM:-}" ]]; then echo 'Set DEVELOPMENT_TEAM to your already configured Apple development team.' >&2; exit 2; fi
npm ci
node scripts/sync-lib.mjs
./node_modules/.bin/cap sync ios
read -rs -p 'Local developer panel password (8+ characters) ' local_password
echo
printf '%s' "$local_password" | node scripts/private-preview.mjs --ios
unset local_password
out="$PWD/ios/App/output"
mkdir -p "$out"
opts=(-workspace ios/App/App.xcworkspace -scheme App -derivedDataPath "$out/Derived")
if [[ "$mode" == simulator ]]; then
  xcodebuild "${opts[@]}" -configuration Debug -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
  echo "$out/Derived/Build/Products/Debug-iphonesimulator/App.app"
  exit
fi
opts+=(-destination 'generic/platform=iOS' DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM" CODE_SIGN_STYLE=Automatic)
if [[ "$mode" == device ]]; then
  xcodebuild "${opts[@]}" -configuration Debug build
  echo "$out/Derived/Build/Products/Debug-iphoneos/App.app"
  exit
fi
archive="$out/Sarraf-4.4-$(date +%Y%m%d-%H%M%S)"
xcodebuild "${opts[@]}" -configuration Release -archivePath "$archive.xcarchive" archive
method=development
if xcodebuild -help 2>&1 | grep -i 'debugging' >/dev/null; then method=debugging; fi
/usr/bin/plutil -create xml1 "$archive.plist"
/usr/bin/plutil -insert method -string "$method" "$archive.plist"
/usr/bin/plutil -insert destination -string export "$archive.plist"
/usr/bin/plutil -insert teamID -string "$DEVELOPMENT_TEAM" "$archive.plist"
/usr/bin/plutil -insert signingStyle -string automatic "$archive.plist"
xcodebuild -exportArchive -archivePath "$archive.xcarchive" -exportPath "$archive" -exportOptionsPlist "$archive.plist"
find "$archive" -name '*.ipa' -print
