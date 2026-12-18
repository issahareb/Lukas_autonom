#!/bin/sh
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
set -eu

# Keep existing Compose and bind mounts working. Never infer persistence from
# the directory alone. An explicit setting (including an empty value) wins.
if [ -z "${LUKAS_DATEN_DIR+x}" ] && grep -qs '^[^ ]* /daten ' /proc/self/mounts; then
  export LUKAS_DATEN_DIR=/daten
fi
exec "$@"
