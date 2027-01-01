#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# The runner also ships other toolchains, including release candidates. Use the same
# stable Xcode for the app, its UI tests and the TestFlight export.
set -euo pipefail
version=27.2
export DEVELOPER_DIR="/Applications/Xcode_$version.app/Contents/Developer"
xcodebuild -version
for platform in iphoneos iphonesimulator; do
  sdk="$(xcrun --sdk "$platform" --show-sdk-version)"
  echo "$platform SDK $sdk"
  [[ "$sdk" == "$version" ]] || { echo "Expected $platform SDK $version" >&2; exit 1; }
done
# Catch a missing uploader on the CI image before starting a release.
xcrun --find altool
echo "DEVELOPER_DIR=$DEVELOPER_DIR" >> "$GITHUB_ENV"
