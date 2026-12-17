#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Local development only. Credentials never enter the unit.
set -euo pipefail
umask 077
: "${PAW_PG_BIN:?}" "${PAW_LLAMA_SERVER:?}" "${PAW_GGUF:?}"
repo=$(realpath "${1:?PawBench checkout or project root}")
case "${3:-paw}" in
  paw) entry=(pilot.py "$repo");;
  files) entry=(file_eval.py);;
  *) exit 2;;
esac
out=$(realpath -m "${2:?private output directory}")
project=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
case "$out/" in "$project/"*|"$repo/"*) echo 'Ausgabe außerhalb der Repositories wählen' >&2; exit 1;; esac
mkdir -p -m 700 "$out"
[[ $(stat -c '%u:%a' "$out") == "$(id -u):700" ]]
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
unit="lukas-paw-$(printf '%s' "$out" | sha256sum | cut -c1-16)"
# The user service manager owns the job and stops its whole cgroup on timeout.
systemd-run --user --unit="$unit" --collect --working-directory="$project" \
  --property=RuntimeMaxSec=1100 --property=MemoryMax=10G --property=CPUQuota=900% \
  --property=TasksMax=256 --property=UMask=0077 --property=NoNewPrivileges=yes \
  --property=StandardOutput=journal --property=StandardError=journal \
  /usr/bin/env -i PATH="$PATH" HOME="$out" DOCKER_CONFIG="$HOME/.docker" \
  PAW_LOCAL_PROFILE="${PAW_LOCAL_PROFILE:-qwen3-0.6b}" \
  PAW_LLAMA_SERVER="$(realpath "$PAW_LLAMA_SERVER")" PAW_GGUF="$(realpath "$PAW_GGUF")" \
  PAW_PG_BIN="$(realpath "$PAW_PG_BIN")" \
  /usr/bin/python3 -B artifacts/api-server/bench/paw/"${entry[@]}" "$out"
