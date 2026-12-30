#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Starts the simulator for ui-tests.sh and does not wait until it has settled. Meant for a fresh Mac in CI.
set -euo pipefail
device="${LUKAS_SIMULATOR:-iPhone 17 Pro}"
[ -z "${CI:-}" ] || sudo -n mdutil -a -i off >/dev/null 2>&1 || true
if [ -n "${CI:-}" ] && ! pgrep -f scripts/calm.sh >/dev/null; then
  nohup bash "$(dirname "$0")/calm.sh" >/dev/null 2>&1 &
fi
# A fresh Mac sometimes needs minutes to list its devices.
for _ in $(seq 60); do grep -qF "$device (" <<<"$(xcrun simctl list devices available)" && break; sleep 5; done
# It may run already.
xcrun simctl boot "$device" || true
