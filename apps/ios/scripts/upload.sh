#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Signs the app with the App Store Connect key and uploads it to TestFlight.
# Xcode creates certificate and profile itself at the export. No iPhone has to be registered for that.
# Runs on a Mac with Xcode 26.
# LUKAS_CLOUD is another host of the hosted Lukas than the one in the project.
# TestFlight targets hosted accounts. A local Personal-only release must be explicit.
set -euo pipefail
for name in ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_P8 APPLE_TEAM_ID BUILD_NUMBER; do
  [ -n "${!name:-}" ] || { echo "$name is missing. See apps/ios/store/README.md."; exit 1; }
done
cd "$(dirname "$0")/../../.."
if [[ "${LUKAS_PERSONAL_ONLY:-}" == 1 && -z "${GITHUB_ACTIONS:-}" ]]; then
  [[ -z "${LUKAS_CLOUD:-}" ]] || { echo "Conflicting release targets"; exit 1; }
else
  # Without another host the one of the project counts.
  export LUKAS_CLOUD="${LUKAS_CLOUD:-$(sed -n 's/.*LUKAS_CLOUD = "\(.*\)";.*/\1/p' apps/ios/Lukas.xcodeproj/project.pbxproj | head -1)}"
  node apps/ios/scripts/check-computers.mjs
fi
python3 apps/ios/scripts/check-store.py --upload "${LUKAS_LISTING:?Select testers, cloud or self-hosted}" --cloud "${LUKAS_CLOUD:-}"
node apps/ios/scripts/store-texts.mjs
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
(umask 077 && printf '%s\n' "$ASC_KEY_P8" >"$work/key.p8")
access=(-allowProvisioningUpdates -authenticationKeyPath "$work/key.p8" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")

# The build of the public listing talks only to a service without private invitations (LUKAS_CLOUD_STORE=1).
bash apps/ios/scripts/build.sh device LUKAS_STORE="$([[ "$LUKAS_LISTING" == cloud ]] && echo 1)" DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CURRENT_PROJECT_VERSION="$BUILD_NUMBER" ${LUKAS_CLOUD:+LUKAS_CLOUD="$LUKAS_CLOUD"}

if [[ -n "${LUKAS_CLOUD:-}" ]]; then
  built="$(plutil -extract LukasCloud raw -o - build/Lukas.xcarchive/Products/Applications/Lukas.app/Info.plist)"
  [[ "$built" == "$LUKAS_CLOUD" ]] || { echo "Cloud address missing from archive"; exit 1; }
fi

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
xcodebuild -exportArchive -archivePath build/Lukas.xcarchive -exportOptionsPlist "$work/export.plist" -exportPath "$work/export" "${access[@]}"
echo "Uploaded. App Store Connect needs a few minutes before the build appears in TestFlight."
