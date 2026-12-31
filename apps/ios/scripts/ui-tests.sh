#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Runs UI tests from an existing build and keeps their pictures.
#   ui-tests.sh <folder> <de|en> <dark: 0|1> <class or class/test>...
set -euo pipefail
folder="$1" language="$2" dark="$3"
shift 3
chosen=()
for test in "$@"; do chosen+=("-only-testing:LukasUITests/$test"); done
[ "${#chosen[@]}" -gt 0 ] || { echo "Which tests?"; exit 2; }
results="build/results/$folder.xcresult"
mkdir -p build/results "build/pictures/$folder"
# What build.sh wrote, here or on another Mac. The paths in it are relative.
plan="$(find build/ios/Build/Products -maxdepth 1 -name "*.xctestrun" 2>/dev/null | head -1 || true)"
[ -n "$plan" ] || { echo "Run build.sh simulator first."; exit 2; }
device="${LUKAS_SIMULATOR:-iPhone 17 Pro}"
bash "$(dirname "$0")/simulator.sh"
# The status bar as Apple shows it: 9:41, full signal, full battery. Without it the pictures still count.
xcrun simctl bootstatus "$device" -b >/dev/null 2>&1 || true
xcrun simctl status_bar "$device" override --time "9:41" --dataNetwork wifi --wifiMode active --wifiBars 3 \
  --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100 || true
if [ "$dark" = 1 ]; then appearance=dark; else appearance=light; fi
xcrun simctl ui "$device" appearance "$appearance"
# A simulator that has just started keeps the whole Mac busy for minutes with work of its own.
# An app that never gets its turn looks as if it hangs, so the walk begins when the Mac has room for it.
busiest() { uptime; ps -Aro %cpu,comm | sed -n 1,7p; }
wait_for_room() {
  cores="$(sysctl -n hw.ncpu)"
  for _ in $(seq 180); do
    load="$(sysctl -n vm.loadavg | tr ',' '.' | awk '{print int($2)}')"
    [ "$load" -lt "$cores" ] && break
    sleep 5
  done
}
{ busiest; wait_for_room; busiest; } | tee "build/results/$folder-before.log"
# Ends a command that does not answer. macOS has no `timeout`.
within() { perl -e 'alarm shift; exec @ARGV' "$@"; }
begun() { grep -qE "Test Case .* started|The test runner failed|\*\* TEST" "build/results/$folder.log"; }
# xcodebuild sometimes waits for the simulator for ever and starts no test. The walk ends then with status 75.
# The time a test may take includes the start of the app. On a busy Mac that alone has taken three minutes.
walk() {
  status=0
  rm -rf "$results"
  TEST_RUNNER_LUKAS_LANGUAGE="$language" \
  xcodebuild test-without-building -xctestrun "$plan" \
  -destination "platform=iOS Simulator,name=$device" -derivedDataPath build/ios \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 600 \
  -collect-test-diagnostics never \
  "${chosen[@]}" -resultBundlePath "$results" >"build/results/$folder.log" 2>&1 &
  tests=$!
  deadline=$(($(date +%s) + ${LUKAS_START_SECONDS:-480}))
  while kill -0 "$tests" 2>/dev/null && ! begun; do
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "No test has started. Keeping what xcodebuild was doing."
      { busiest; within 60 sample "$tests" 5; } >"build/results/$folder-no-start.log" 2>&1 || true
      kill "$tests" 2>/dev/null || true
      sleep 5
      kill -9 "$tests" 2>/dev/null || true
      wait "$tests" 2>/dev/null || true
      status=75
      return
    fi
    sleep 5
  done
  wait "$tests" || status=$?
}
# When the app keeps a walk waiting, keep what it was doing. The log only says that it waited.
watch_app() {
  kept=0
  while [ "$kept" -lt 20 ]; do
    sleep 5
    app="$(pgrep -x Lukas | head -1 || true)"
    [ -n "$app" ] && [ -f "build/results/$folder.log" ] || continue
    waited=$(($(date +%s) - $(/usr/bin/stat -f %m "build/results/$folder.log")))
    [ "$waited" -ge 20 ] || continue
    kept=$((kept + 1))
    {
      tail -n 1 "build/results/$folder.log"
      ps -o %cpu=,time= -p "$app"
      busiest
      sample "$app" 2
    } >"build/results/$folder-waiting-$kept.log" 2>&1 || true
    sleep 15
  done
}
watch_app &
watcher=$!
trap 'kill "$watcher" 2>/dev/null || true' EXIT
walk
# A freshly started simulator is sometimes not ready. Then no test has run at all, and one more start is fair.
if [ "$status" = 75 ] || grep -q "The test runner failed to initialize for UI testing" "build/results/$folder.log"; then
  cp "build/results/$folder.log" "build/results/$folder-first-start.log"
  if [ "$status" = 75 ]; then
    within 120 xcrun simctl shutdown "$device" || true
    within 120 xcrun simctl boot "$device" || true
    within 300 xcrun simctl bootstatus "$device" >/dev/null 2>&1 || true
  fi
  walk
fi
grep -E "Test Case .*(passed|failed|skipped)|error:|^graphics:|\*\* TEST" "build/results/$folder.log" | sed "s#$PWD/##" || true
xcrun xcresulttool export attachments --path "$results" --output-path "build/pictures/$folder" >/dev/null || true
exit "$status"
