#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Runs one class of UI tests from an existing build and keeps its pictures.
#   ui-tests.sh <folder> <de|en> <dark: 0|1> <test class>
set -euo pipefail
folder="$1" language="$2" dark="$3" class="$4"
results="build/results/$folder.xcresult"
mkdir -p build/results "build/pictures/$folder"
device="${LUKAS_SIMULATOR:-iPhone 17 Pro}"
# A fresh Mac sometimes needs minutes to list its devices.
for _ in $(seq 60); do xcrun simctl list devices available | grep -qF "$device (" && break; sleep 5; done
# The status bar as Apple shows it: 9:41, full signal, full battery. Without it the pictures still count.
xcrun simctl bootstatus "$device" -b >/dev/null 2>&1 || true
xcrun simctl status_bar "$device" override --time "9:41" --dataNetwork wifi --wifiMode active --wifiBars 3 \
  --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100 || true
if [ "$dark" = 1 ]; then appearance=dark; else appearance=light; fi
xcrun simctl ui "$device" appearance "$appearance"
walk() {
  status=0
  rm -rf "$results"
  TEST_RUNNER_LUKAS_LANGUAGE="$language" \
  xcodebuild test-without-building -project apps/ios/Lukas.xcodeproj -scheme Lukas \
  -destination "platform=iOS Simulator,name=$device" -derivedDataPath build/ios \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 300 \
  -only-testing:"LukasUITests/$class" -resultBundlePath "$results" >"build/results/$folder.log" 2>&1 || status=$?
}
walk
# A freshly started simulator is sometimes not ready. Then no test has run at all, and one more start is fair.
if grep -q "The test runner failed to initialize for UI testing" "build/results/$folder.log"; then
  cp "build/results/$folder.log" "build/results/$folder-first-start.log"
  walk
fi
grep -E "Test Case .*(passed|failed|skipped)|error:|^graphics:|\*\* TEST" "build/results/$folder.log" | sed "s#$PWD/##" || true
xcrun xcresulttool export attachments --path "$results" --output-path "build/pictures/$folder" >/dev/null || true
exit "$status"
