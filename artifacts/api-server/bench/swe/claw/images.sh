#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Pulls prebuilt SWE-bench eval images and tags them under both names the
# Claw-SWE-Bench workspace and the official harness look for.
#   bash images.sh instances.txt            pull every instance in the file
#   bash images.sh instances.txt --entfernen  remove them again (frees disk)
# REGISTRY defaults to mirror.gcr.io (Docker Hub is often rate limited).
set -uo pipefail
DATEI="${1:?instance file (one instance_id per line)}"
MODUS="${2:-}"
REGISTRY="${REGISTRY:-mirror.gcr.io}"
case "$MODUS" in ""|--remove|--entfernen) ;; *) echo "Invalid image action" >&2; exit 2;; esac
awk 'NF && ($0 !~ /^[a-z0-9][a-z0-9_.-]*$/ || seen[$0]++) { exit 1 } NF { count++ } END { if (!count) exit 1 }' "$DATEI" ||
  { echo "Invalid, duplicate or empty task ID list" >&2; exit 2; }

image_id() {
  docker image inspect "$1" --format '{{.Id}}' 2>/dev/null
}
prepare_image() {
  local local_id remote_id mirror_id attempt
  local_id=$(image_id "$lokal") || local_id=""
  remote_id=$(image_id "$hub") || remote_id=""
  if [[ -z "$remote_id" ]]; then
    for attempt in 1 2 3; do
      if docker pull -q "$quelle" >/dev/null; then
        mirror_id=$(image_id "$quelle") || return 1
        [[ -n "$mirror_id" && ( -z "$local_id" || "$local_id" = "$mirror_id" ) ]] || return 1
        docker tag "$quelle" "$hub" || return 1
        remote_id=$(image_id "$hub") || return 1
        [[ "$remote_id" = "$mirror_id" ]] || return 1
        break
      fi
      if ((attempt < 3)); then sleep $((attempt * 10)); fi
    done
  fi
  [[ -n "$remote_id" ]] || return 1
  if [[ -z "$local_id" ]]; then
    docker tag "$hub" "$lokal" || return 1
    local_id=$(image_id "$lokal") || return 1
  fi
  [[ "$local_id" = "$remote_id" ]]
}
ok=0; fehler=0
while IFS= read -r id || [ -n "$id" ]; do
  [ -z "$id" ] && continue
  m="${id//__/_1776_}"
  hub="swebench/sweb.eval.x86_64.$m:latest"
  lokal="sweb.eval.x86_64.$id:latest"
  quelle="$REGISTRY/$hub"
  if [[ "$MODUS" == --remove || "$MODUS" == --entfernen ]]; then
    docker rmi "$lokal" "$hub" >/dev/null 2>&1 || fehler=$((fehler+1))
    continue
  fi
  if prepare_image; then
    echo "Ready $id"; ok=$((ok+1))
  else
    echo "Missing or inconsistent image for $id" >&2; fehler=$((fehler+1))
  fi
done < "$DATEI"
echo "Ready $ok, errors $fehler"
[ "$fehler" = 0 ]
