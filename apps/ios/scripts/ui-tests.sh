#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Runs one class of UI tests from an existing build and keeps its pictures.
#   ui-tests.sh <folder> <de|en> <dark: 0|1> <test class>
set -euo pipefail
folder="$1" language="$2" dark="$3" class="$4"
results="build/results/$folder.xcresult"
mkdir -p build/results "build/pictures/$folder"
rm -rf "$results"
status=0
TEST_RUNNER_LUKAS_LANGUAGE="$language" TEST_RUNNER_LUKAS_DARK="$dark" \
  xcodebuild test-without-building -project apps/ios/Lukas.xcodeproj -scheme Lukas \
  -destination "platform=iOS Simulator,name=${LUKAS_SIMULATOR:-iPhone 17 Pro}" -derivedDataPath build/ios \
  -only-testing:"LukasUITests/$class" -resultBundlePath "$results" >"build/results/$folder.log" 2>&1 || status=$?
grep -E "Test Case .*(passed|failed|skipped)|error:|\*\* TEST" "build/results/$folder.log" | sed "s#$PWD/##" || true
xcrun xcresulttool export attachments --path "$results" --output-path "build/pictures/$folder" >/dev/null || true
exit "$status"
