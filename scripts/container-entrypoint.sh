#!/bin/sh
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
set -eu

# Keep existing Compose and bind mounts working. Never infer persistence from
# the directory alone. An explicit setting (including an empty value) wins.
# Do not generate long-lived credentials on a RAM-backed mount.
if [ -z "${LUKAS_DATEN_DIR+x}" ] &&
   grep -Eq '^[^ ]+ /daten [^ ]+ ' /proc/self/mounts &&
   ! grep -Eq '^[^ ]+ /daten (tmpfs|ramfs) ' /proc/self/mounts; then
  export LUKAS_DATEN_DIR=/daten
fi
exec "$@"
