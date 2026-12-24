#!/usr/bin/env bash
set -euo pipefail
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "An iOS IPA must be built on macOS with Xcode. This script does not create a fake IPA on Windows." >&2
  exit 1
fi
: "${APPLE_TEAM_ID:?Set APPLE_TEAM_ID to your Apple Developer team ID. Configure signing in Xcode first.}"
mobile_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$mobile_root"
npm run build
node node_modules/@capacitor/cli/bin/capacitor sync ios
mkdir -p build/ios
export_method="${MALAR_IOS_EXPORT_METHOD:-debugging}"
case "$export_method" in debugging|ad-hoc|release-testing|app-store-connect) ;; *) echo "Unsupported IPA export method" >&2; exit 1;; esac
export APPLE_TEAM_ID MALAR_IOS_EXPORT_METHOD="$export_method"
python3 - <<'PY'
import os,plistlib
with open('build/ios/ExportOptions.plist','wb') as f:
    plistlib.dump({'method':os.environ['MALAR_IOS_EXPORT_METHOD'],'teamID':os.environ['APPLE_TEAM_ID'],'signingStyle':'automatic'},f)
PY
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -destination 'generic/platform=iOS' -archivePath build/ios/Plateora.xcarchive DEVELOPMENT_TEAM="$APPLE_TEAM_ID" -allowProvisioningUpdates archive
xcodebuild -exportArchive -archivePath build/ios/Plateora.xcarchive -exportPath build/ios/ipa -exportOptionsPlist build/ios/ExportOptions.plist -allowProvisioningUpdates
echo "Signed IPA exported to $mobile_root/build/ios/ipa. Test on a provisioned iPhone before distribution."
