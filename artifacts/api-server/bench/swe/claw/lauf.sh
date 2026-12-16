#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Runs Lukas on Claw-SWE-Bench (inference + official evaluation).
#   bash lauf.sh <run_id> [instance_file] [extra run_infer.py args...]
#
# Environment (defaults in brackets):
#   CLAW_BENCH        Claw-SWE-Bench checkout          [/home/user/bench/claw-swe-bench]
#   CLAW_PYTHON       python for run_infer/run_eval     [$CLAW_BENCH/../runner-env/bin/python]
#   SWEBENCH_VENV     venv with swebench installed      [$CLAW_BENCH/../swe-bench-env]
#   SWEBENCH_WORK_DIR harness working dir (logs)        [$CLAW_BENCH/../work]
#   LUKAS_MODEL_CODE  model spec for the coder, e.g. openai:<model> or local:<model>
#                     (or pass --model local:<model> as extra arg)
#   CLAW_WORKERS      parallel instances                [1]
#   CLAW_TIMEOUT      seconds per instance              [3600]
#   SWEBENCH_NAMESPACE image namespace for evaluation    [swebench] ("" rebuilds images)
#   STAPEL            instances per batch; 0 = all at once [0]
#                     Per batch: pull images, add proxy CA, infer, evaluate, remove images.
#                     Keeps disk use at ~1.5 GB x STAPEL.
#   NETZ_CA           CA file for TLS-intercepting proxies; "off" skips [/root/.ccr/ca-bundle.crt if present]
#   BILDER_BEHALTEN   1 keeps images after each batch    [0]
#   DATENSATZ         verified | multilingual            [verified]
# Re-running the same run_id resumes: batches whose instances all have an
# official report are skipped (no image pull), inference skips finished ones.
# Requires swebench 4.x in SWEBENCH_VENV (5.x dropped --namespace).
# Tools run inside the task container via docker exec with --network none;
# the model is called from the host, so SWE_NETWORK_WHITELIST defaults to "off".
set -euo pipefail
RUN_ID="${1:?run_id}"
HIER="$(cd "$(dirname "$0")" && pwd)"
# A run that is computed on another machine is skipped here when
# $CLAW_BENCH/../anderswo/<run_id> exists (e.g. the 300 split across servers).
if [ -e "${CLAW_BENCH:-/home/user/bench/claw-swe-bench}/../anderswo/$RUN_ID" ]; then
  echo "=== $RUN_ID laeuft auf einem anderen Rechner, hier uebersprungen"; exit 0
fi
INSTANZEN="${2:-$HIER/mini10.txt}"
shift $(( $# >= 2 ? 2 : 1 ))
CLAW_BENCH="${CLAW_BENCH:-/home/user/bench/claw-swe-bench}"
CLAW_PYTHON="${CLAW_PYTHON:-$CLAW_BENCH/../runner-env/bin/python}"
export SWEBENCH_VENV="${SWEBENCH_VENV:-$CLAW_BENCH/../swe-bench-env}"
export SWEBENCH_WORK_DIR="${SWEBENCH_WORK_DIR:-$CLAW_BENCH/../work}"
export SWE_NETWORK_WHITELIST="${SWE_NETWORK_WHITELIST:-off}"
export SWEBENCH_NAMESPACE="${SWEBENCH_NAMESPACE:-swebench}"
export LUKAS_CODER="${LUKAS_CODER:-$CLAW_BENCH/lukas/lukas-coder.mjs}"
# Node's fetch ignores HTTPS_PROXY unless told otherwise (Node >= 22.21).
if [ -n "${HTTPS_PROXY:-}" ]; then export NODE_USE_ENV_PROXY="${NODE_USE_ENV_PROXY:-1}"; fi
if [ -z "${NETZ_CA:-}" ] && [ -s /root/.ccr/ca-bundle.crt ]; then NETZ_CA=/root/.ccr/ca-bundle.crt; fi
mkdir -p "$SWEBENCH_WORK_DIR"
INSTANZEN="$(cd "$(dirname "$INSTANZEN")" && pwd)/$(basename "$INSTANZEN")"
STAPEL="${STAPEL:-0}"
DATENSATZ="${DATENSATZ:-verified}"
ausgewertet() { compgen -G "$SWEBENCH_WORK_DIR/logs/run_evaluation/$RUN_ID/*/$1/report.json" >/dev/null; }

# Images already present first, so a batch never pulls what is on disk.
LISTE="$(mktemp)"; trap 'rm -f "$LISTE" "$LISTE".*' EXIT
while read -r id; do [ -n "$id" ] && docker image inspect "sweb.eval.x86_64.$id:latest" >/dev/null 2>&1 && echo "$id"; done < "$INSTANZEN" > "$LISTE.da" || true
grep -vxFf "$LISTE.da" "$INSTANZEN" | grep -v '^$' > "$LISTE.neu" || true
cat "$LISTE.da" "$LISTE.neu" > "$LISTE"
GESAMT=$(wc -l < "$LISTE")
[ "$STAPEL" -gt 0 ] || STAPEL=$GESAMT
split -l "$STAPEL" -d -a 3 "$LISTE" "$LISTE.stapel."

for teil in "$LISTE".stapel.*; do
  offen=0; while read -r id; do ausgewertet "$id" || offen=1; done < "$teil"
  if [ "$offen" = 0 ]; then echo "=== Stapel $(basename "$teil" | sed 's/.*\.//'): schon ausgewertet, uebersprungen"; continue; fi
  ids=$(tr '\n' ' ' < "$teil")
  echo "=== Stapel $(basename "$teil" | sed 's/.*\.//'): $(wc -l < "$teil") Instanzen"
  bash "$HIER/bilder.sh" "$teil"
  if [ -n "${NETZ_CA:-}" ] && [ "$NETZ_CA" != "off" ]; then bash "$HIER/netz-ca.sh" "$teil" "$NETZ_CA"; fi
  # Nur Infrastruktur-Abbrueche duerfen wiederholt werden (bereinige.py).
  python3 "$HIER/bereinige.py" "$CLAW_BENCH/artifacts/$RUN_ID" offen "$teil" > "$teil.lauf"
  if [ -s "$teil.lauf" ]; then
    (cd "$CLAW_BENCH" && "$CLAW_PYTHON" run_infer.py --claw lukas --dataset "$DATENSATZ" --run_id "$RUN_ID" \
      --instance_file "$teil.lauf" --timeout "${CLAW_TIMEOUT:-3600}" --workers "${CLAW_WORKERS:-1}" "$@")
  fi
  python3 "$HIER/bereinige.py" "$CLAW_BENCH/artifacts/$RUN_ID" praediktionen
  # shellcheck disable=SC2086
  (cd "$CLAW_BENCH" && "$CLAW_PYTHON" run_eval.py --run_id "$RUN_ID" --dataset "$DATENSATZ" --max_workers "${EVAL_WORKERS:-1}" --instance_ids $ids) || echo "Auswertung des Stapels meldete einen Fehler"
  if [ "${BILDER_BEHALTEN:-0}" != 1 ]; then
    bash "$HIER/bilder.sh" "$teil" --entfernen
    # netz-ca.sh baut je Instanz eine Schicht; ohne Aufraeumen waechst der
    # Build-Cache um mehrere GB pro Stapel.
    docker builder prune -f >/dev/null 2>&1 || true
  fi
done

python3 "$HIER/auswertung.py" "$RUN_ID" "$INSTANZEN" --bench "$CLAW_BENCH" --work "$SWEBENCH_WORK_DIR"
