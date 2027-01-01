#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Export and inspect the distribution IPA before sending it to TestFlight.
# Local option: --export-only /path/to/new.ipa signs and checks without uploading.
# Xcode creates certificate and profile itself at the export. No iPhone has to be registered for that.
# Requires Xcode 27 or later and the iOS 27 or later SDK.
# LUKAS_CLOUD is another host of the hosted Lukas than the one in the project.
# TestFlight targets hosted accounts. A local Personal-only release must be explicit.
set -euo pipefail
output=
if [[ "$#" != 0 ]]; then
  if [[ "$#" != 2 || "$1" != --export-only || "$2" != /*.ipa || -e "$2" || -L "$2" ]]; then
    echo "Expected no arguments or --export-only /absolute/path/to/new.ipa" >&2
    exit 2
  fi
  output="$2"
fi
for name in ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_P8 APPLE_TEAM_ID BUILD_NUMBER; do
  [ -n "${!name:-}" ] || { echo "$name is missing. See apps/ios/store/README.md."; exit 1; }
done
[[ "$ASC_KEY_ID" =~ ^[A-Za-z0-9]+$ && "$APPLE_TEAM_ID" =~ ^[A-Za-z0-9]+$ ]] || {
  echo "Invalid key or team identifier" >&2
  exit 1
}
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
work="$(cd "$work" && pwd -P)"
trap 'rm -rf "$work"' EXIT
mkdir -m 700 "$work/private_keys"
key="$work/private_keys/AuthKey_${ASC_KEY_ID}.p8"
(umask 077 && printf '%s\n' "$ASC_KEY_P8" >"$key")
unset ASC_KEY_P8
access=(-allowProvisioningUpdates -authenticationKeyPath "$key" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")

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
<key>destination</key><string>export</string>
<key>manageAppVersionAndBuildNumber</key><false/>
<key>teamID</key><string>$APPLE_TEAM_ID</string>
<key>signingStyle</key><string>automatic</string>
<key>testFlightInternalTestingOnly</key><false/>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath build/Lukas.xcarchive -exportOptionsPlist "$work/export.plist" -exportPath "$work/export" "${access[@]}"
# Inspect the actual distribution package, without re-signing it for the upload.
shopt -s nullglob
packages=("$work/export/"*.ipa)
if [[ ${#packages[@]} != 1 || ! -f "${packages[0]}" ]]; then
  echo "Expected exactly one exported IPA" >&2
  exit 1
fi
ipa="${packages[0]}"
ditto -x -k "$ipa" "$work/unpacked"
python3 apps/ios/scripts/check-store.py --payload "$work/unpacked/Payload" \
  --team "$APPLE_TEAM_ID" --build-number "$BUILD_NUMBER" --cloud "${LUKAS_CLOUD:-}"

if [[ -n "$output" ]]; then
  (set -C; umask 077; cat "$ipa" >"$output")
  echo "Exported without uploading."
  exit 0
fi

# altool looks for AuthKey_<id>.p8 in ./private_keys.
(
  cd "$work"
  API_PRIVATE_KEYS_DIR="$work/private_keys" xcrun altool --upload-app -f "$ipa" -t ios \
    --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"
)
echo "Uploaded. App Store Connect needs a few minutes before the build appears in TestFlight."
