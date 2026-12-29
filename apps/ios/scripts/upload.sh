#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Signs the app with the App Store Connect key and uploads it to TestFlight.
# Xcode creates certificate and profile itself. Runs on a Mac with Xcode 26.
set -euo pipefail
for name in ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_P8 APPLE_TEAM_ID BUILD_NUMBER; do
  [ -n "${!name:-}" ] || { echo "$name is missing. See apps/ios/store/README.md."; exit 1; }
done
cd "$(dirname "$0")/../../.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
(umask 077 && printf '%s\n' "$ASC_KEY_P8" >"$work/key.p8")
access=(-allowProvisioningUpdates -authenticationKeyPath "$work/key.p8" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")

xcodebuild archive -quiet -project apps/ios/Lukas.xcodeproj -scheme Lukas -destination "generic/platform=iOS" \
  -archivePath "$work/Lukas.xcarchive" DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CURRENT_PROJECT_VERSION="$BUILD_NUMBER" "${access[@]}"

cat >"$work/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>upload</string>
<key>teamID</key><string>$APPLE_TEAM_ID</string>
<key>signingStyle</key><string>automatic</string>
<key>testFlightInternalTestingOnly</key><false/>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath "$work/Lukas.xcarchive" -exportOptionsPlist "$work/export.plist" -exportPath "$work/export" "${access[@]}"
echo "Uploaded. App Store Connect needs a few minutes before the build appears in TestFlight."
