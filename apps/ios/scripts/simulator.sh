#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Starts the simulator for ui-tests.sh and does not wait until it has settled. Meant for a fresh Mac in CI.
set -euo pipefail
device="${LUKAS_SIMULATOR:-iPhone 18 Pro}"
[ -z "${CI:-}" ] || sudo -n mdutil -a -i off >/dev/null 2>&1 || true
if [ -n "${CI:-}" ] && ! pgrep -f scripts/calm.sh >/dev/null; then
  nohup bash "$(dirname "$0")/calm.sh" >/dev/null 2>&1 &
fi
# A fresh Mac sometimes needs minutes to list its devices.
sdk="$(xcrun --sdk iphonesimulator --show-sdk-version)"
for _ in $(seq 60); do
  id="$(xcrun simctl list devices available --json | python3 "$(dirname "$0")/ios_sdk.py" "$sdk" "$device")"
  [ -n "$id" ] && break
  sleep 5
done
[ -n "$id" ] || { echo "Missing $device simulator for iOS $sdk" >&2; exit 1; }
# It may already be running. Return only the selected ID to ui-tests.sh.
xcrun simctl boot "$id" >&2 || true
echo "$id"
