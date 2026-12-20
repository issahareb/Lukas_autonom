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
ok=0; fehler=0
while read -r id; do
  [ -z "$id" ] && continue
  m="${id//__/_1776_}"
  hub="swebench/sweb.eval.x86_64.$m:latest"
  lokal="sweb.eval.x86_64.$id:latest"
  if [ "$MODUS" = "--entfernen" ]; then
    docker rmi "$lokal" "$hub" >/dev/null 2>&1 && echo "entfernt $id"
    continue
  fi
  if docker image inspect "$lokal" >/dev/null 2>&1; then echo "vorhanden $id"; ok=$((ok+1)); continue; fi
  quelle="$REGISTRY/$hub"
  geladen=0
  for versuch in 1 2 3; do
    if docker pull -q "$quelle" >/dev/null; then geladen=1; break; fi
    sleep $((versuch * 10))
  done
  if [ "$geladen" = 1 ]; then
    docker tag "$quelle" "$hub" && docker tag "$quelle" "$lokal"
    [ "$quelle" != "$hub" ] && docker rmi "$quelle" >/dev/null 2>&1
    echo "geladen $id"; ok=$((ok+1))
  else
    echo "FEHLER $id"; fehler=$((fehler+1))
  fi
done < "$DATEI"
[ "$MODUS" = "--entfernen" ] || echo "fertig: $ok ok, $fehler Fehler"
[ "$fehler" = 0 ]
