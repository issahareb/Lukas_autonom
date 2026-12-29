#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Builds the app without an Apple account and prints only what went wrong. The full log stays in build/.
#   build.sh simulator   the app and its UI tests, for ui-tests.sh
#   build.sh device      the release version for a real iPhone, as the App Store gets it
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p build
log="build/ios-$1.log"
options=(-project apps/ios/Lukas.xcodeproj -scheme Lukas)
case "$1" in
  # Any simulator will do for building: a fresh Mac sometimes needs minutes to list its devices.
  simulator) options+=(build-for-testing -destination "generic/platform=iOS Simulator" -derivedDataPath build/ios ARCHS="$(uname -m)"
    # Signed for this Mac only: without any signature iOS refuses the app its keychain.
    CODE_SIGN_IDENTITY=-) ;;
  device) options+=(build -configuration Release -destination "generic/platform=iOS" -derivedDataPath build/device CODE_SIGNING_ALLOWED=NO) ;;
  *) echo "build.sh <simulator|device>"; exit 2 ;;
esac
result=0
xcodebuild "${options[@]}" >"$log" 2>&1 || result=$?
grep -E "(error|warning): |\*\* " "$log" | sort -u | head -80 || true
# A crash of the compiler is not an "error:" line. The stack dump names the place.
grep -A 14 -E "Stack dump|LLVM ERROR|fatal error|Assertion failed" "$log" | cut -c1-600 | head -60 || true
exit "$result"
