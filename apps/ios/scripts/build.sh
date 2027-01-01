#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Builds the app without an Apple account and prints only what went wrong. The full log stays in build/.
#   build.sh simulator   the app and its UI tests, for ui-tests.sh
#   build.sh device      the release version for a real iPhone, as an archive that upload.sh signs for the App Store
# Further arguments go to xcodebuild.
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p build
log="build/ios-$1.log" archive="build/Lukas.xcarchive"
options=(-project apps/ios/Lukas.xcodeproj -scheme Lukas)
case "$1" in
  # Any simulator will do for building: a fresh Mac sometimes needs minutes to list its devices.
  simulator) options+=(build-for-testing -destination "generic/platform=iOS Simulator" -derivedDataPath build/ios ARCHS="$(uname -m)"
    # Signed for this Mac only: without any signature iOS refuses the app its keychain.
    CODE_SIGN_IDENTITY=-) ;;
  # Signed for nobody yet. Xcode would want a development profile here, and Apple gives none to an account
  # without a registered iPhone. Without any signature the export would not know the app's entitlements.
  device) options+=(archive -destination "generic/platform=iOS" -derivedDataPath build/device -archivePath "$archive"
    CODE_SIGN_IDENTITY=- AD_HOC_CODE_SIGNING_ALLOWED=YES) ;;
  *) echo "build.sh <simulator|device>"; exit 2 ;;
esac
result=0
xcodebuild "${options[@]}" "${@:2}" >"$log" 2>&1 || result=$?
grep -E "(error|warning): |\*\* " "$log" | sort -u | head -80 || true
# A crash of the compiler is not an "error:" line. The stack dump names the place.
grep -A 14 -E "Stack dump|LLVM ERROR|fatal error|Assertion failed" "$log" | cut -c1-600 | head -60 || true
if [ "$1" = device ] && [ "$result" = 0 ]; then
  app="$archive/Products/Applications/Lukas.app"
  # Without another host the one of the project counts.
  expected="$(sed -n 's/.*LUKAS_CLOUD = "\(.*\)";.*/\1/p' apps/ios/Lukas.xcodeproj/project.pbxproj | head -1)"
  for arg in "${@:2}"; do
    if [[ "$arg" == LUKAS_CLOUD=* ]]; then expected="${arg#*=}"; fi
  done
  # Verify both embedded signatures and versions before accepting the host archive.
  python3 apps/ios/scripts/check-store.py --archive "$archive" --cloud "$expected"
  for bundle in "$app/PlugIns/VoiceScreen.appex" "$app/PlugIns/LukasWidgets.appex" "$app"; do
    codesign --display --entitlements - "$bundle"
  done
  plutil -extract ApplicationProperties json -o - "$archive/Info.plist"
fi
exit "$result"
