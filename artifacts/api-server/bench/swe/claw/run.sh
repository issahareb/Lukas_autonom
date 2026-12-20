#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Runs Lukas on Claw-SWE-Bench (inference + official evaluation).
#   bash run.sh <run_id> [instance_file] [extra run_infer.py args...]
#
# Environment (defaults in brackets):
#   CLAW_BENCH        Claw-SWE-Bench checkout          [$CLAW_ROOT/claw-swe-bench]
#   CLAW_PYTHON       python for run_infer/run_eval     [$CLAW_ROOT/runner-env/bin/python]
#   SWEBENCH_VENV     venv with swebench installed      [$CLAW_ROOT/swe-bench-env]
#   SWEBENCH_WORK_DIR harness working dir (logs)        [$CLAW_ROOT/work]
#   LUKAS_MODEL_CODE  model spec for the coder, e.g. openai:<model> or local:<model>
#                     (or pass --model local:<model> as extra arg)
#   CLAW_WORKERS      parallel instances                [1]
#   CLAW_TIMEOUT      seconds per instance              [3600]
#   SWEBENCH_NAMESPACE image namespace for evaluation    [swebench] ("" rebuilds images)
#   STAPEL            instances per batch; 0 = all at once [0]
#                     Per batch: pull images, optionally add proxy CA, infer, evaluate.
#                     Setting BILDER_BEHALTEN=0 removes batch tags to save space.
#   NETZ_CA           CA file for TLS-intercepting proxies; "off" skips [off]
#   BILDER_BEHALTEN   1 keeps images after each batch    [1]
#   DATENSATZ         verified | multilingual            [verified]
# Re-running the same run_id resumes: batches whose instances all have an
# official report are skipped (no image pull), inference skips finished ones.
# Requires swebench 4.x in SWEBENCH_VENV (5.x dropped --namespace).
# Tools run inside the task container via docker exec with --network none;
# the model is called from the host, so SWE_NETWORK_WHITELIST defaults to "off".
set -euo pipefail
RUN_ID="${1:?run_id}"
HIER="$(cd "$(dirname "$0")" && pwd)"
source "$HIER/paths.sh"
[[ "$RUN_ID" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || { echo "Invalid run ID" >&2; exit 2; }
# A run that is computed on another machine is skipped here when
# $CLAW_ROOT/anderswo/<run_id> exists (e.g. the 300 split across servers).
if [ -e "$CLAW_ROOT/anderswo/$RUN_ID" ]; then
  echo "=== $RUN_ID laeuft auf einem anderen Rechner, hier uebersprungen"; exit 0
fi
INSTANZEN="${2:-$HIER/mini10.txt}"
shift $(( $# >= 2 ? 2 : 1 ))
export SWE_NETWORK_WHITELIST="${SWE_NETWORK_WHITELIST:-off}"
export SWEBENCH_NAMESPACE="${SWEBENCH_NAMESPACE-swebench}"
# Node's fetch ignores HTTPS_PROXY unless told otherwise (Node >= 22.21).
if [ -n "${HTTPS_PROXY:-}" ]; then export NODE_USE_ENV_PROXY="${NODE_USE_ENV_PROXY:-1}"; fi
[[ -x "$CLAW_PYTHON" && -x "$SWEBENCH_VENV/bin/python" && -s "$LUKAS_CODER" ]] ||
  { echo "Check CLAW_PYTHON, SWEBENCH_VENV and LUKAS_CODER. See claw/README.md." >&2; exit 2; }
[[ -s "$INSTANZEN" ]] || { echo "Missing or empty instance list." >&2; exit 2; }
# Validate before reserving an ID, invoking Docker or creating a work directory.
awk 'NF && ($0 !~ /^[A-Za-z0-9][A-Za-z0-9_.-]*$/ || seen[$0]++) { exit 1 } NF { count++ } END { if (!count) exit 1 }' "$INSTANZEN" ||
  { echo "Invalid or duplicate instance ID." >&2; exit 2; }
[[ "${CLAW_SINGLE_PASS:-0}" =~ ^[01]$ ]] || { echo "CLAW_SINGLE_PASS must be 0 or 1." >&2; exit 2; }
STAPEL="${STAPEL:-0}"
DATENSATZ="${DATENSATZ:-verified}"
[[ "$STAPEL" =~ ^[0-9]+$ && "$DATENSATZ" =~ ^(verified|multilingual)$ ]] ||
  { echo "Invalid batch size or dataset." >&2; exit 2; }
umask 077
if [[ "${CLAW_SINGLE_PASS:-0}" == 1 ]]; then
  # Limit optional switches to avoid overriding the run ID or task list.
  args=("$@")
  declare -A seen=()
  for ((i = 0; i < $#; i += 2)); do
    [[ "${args[i]}" =~ ^--(model|reasoning_effort|max_turns)$ && -n "${args[i+1]:-}" && "${args[i+1]}" != -* ]] ||
      { echo "Use only --model, --max_turns and --reasoning_effort followed by a value." >&2; exit 2; }
    option="${args[i]}"
    value="${args[i+1]}"
    if [[ -v "seen[$option]" ]]; then echo "Repeated option $option." >&2; exit 2; fi
    seen[$option]=1
    case "$option" in
      --max_turns) [[ "$value" =~ ^[1-9][0-9]{0,5}$ ]] || { echo "Invalid turn cap." >&2; exit 2; } ;;
      --reasoning_effort) [[ "$value" =~ ^(low|medium|high|xhigh)$ ]] || { echo "Invalid reasoning effort." >&2; exit 2; } ;;
    esac
  done
  # A comparison may never replace prior attempts or mix two runs.
  if [[ -e "$CLAW_BENCH/artifacts/$RUN_ID" || -e "$SWEBENCH_WORK_DIR/logs/run_evaluation/$RUN_ID" ]]; then
    echo "This run ID already has evidence. Use a fresh ID." >&2
    exit 2
  fi
  mkdir -p "$CLAW_BENCH/artifacts"
  mkdir "$CLAW_BENCH/artifacts/$RUN_ID"
else
  export CLAW_LEGACY_RETRY=1
fi
mkdir -p "$SWEBENCH_WORK_DIR"
INSTANZEN="$(cd "$(dirname "$INSTANZEN")" && pwd)/$(basename "$INSTANZEN")"
ausgewertet() {
  local report
  for report in "$SWEBENCH_WORK_DIR/logs/run_evaluation/$RUN_ID"/*/"$1/report.json"; do
    [[ -f "$report" ]] && return 0
  done
  return 1
}

# Images already present first, so a batch never pulls what is on disk.
LISTE="$(mktemp)"; trap 'rm -f "$LISTE" "$LISTE".*' EXIT
awk 'NF { print }' "$INSTANZEN" > "$LISTE.ids"
while read -r id || [ -n "$id" ]; do [ -n "$id" ] && docker image inspect "sweb.eval.x86_64.$id:latest" >/dev/null 2>&1 && echo "$id"; done < "$LISTE.ids" > "$LISTE.da" || true
grep -vxFf "$LISTE.da" "$LISTE.ids" > "$LISTE.neu" || [[ $? == 1 ]]
cat "$LISTE.da" "$LISTE.neu" > "$LISTE"
GESAMT=$(wc -l < "$LISTE")
[ "$STAPEL" -gt 0 ] || STAPEL=$GESAMT
split -l "$STAPEL" -d -a 3 "$LISTE" "$LISTE.stapel."

for teil in "$LISTE".stapel.*; do
  offen=0; while read -r id; do ausgewertet "$id" || offen=1; done < "$teil"
  if [ "$offen" = 0 ]; then echo "=== Stapel $(basename "$teil" | sed 's/.*\.//'): schon ausgewertet, uebersprungen"; continue; fi
  mapfile -t ids < "$teil"
  echo "=== Stapel $(basename "$teil" | sed 's/.*\.//'): $(wc -l < "$teil") Instanzen"
  bash "$HIER/images.sh" "$teil"
  if [ -n "${NETZ_CA:-}" ] && [ "$NETZ_CA" != "off" ]; then bash "$HIER/network-ca.sh" "$teil" "$NETZ_CA"; fi
  if [[ "${CLAW_SINGLE_PASS:-0}" == 1 ]]; then
    cp "$teil" "$teil.lauf"
  else
    python3 "$HIER/cleanup.py" "$CLAW_BENCH/artifacts/$RUN_ID" offen "$teil" > "$teil.lauf"
  fi
  if [ -s "$teil.lauf" ]; then
    (cd "$CLAW_BENCH" && "$CLAW_PYTHON" run_infer.py --claw lukas --dataset "$DATENSATZ" --run_id "$RUN_ID" \
      --instance_file "$teil.lauf" --timeout "${CLAW_TIMEOUT:-3600}" --workers "${CLAW_WORKERS:-1}" "$@")
  fi
  if [[ "${CLAW_SINGLE_PASS:-0}" != 1 ]]; then
    python3 "$HIER/cleanup.py" "$CLAW_BENCH/artifacts/$RUN_ID" praediktionen
  fi
  (cd "$CLAW_BENCH" && "$CLAW_PYTHON" run_eval.py --run_id "$RUN_ID" --dataset "$DATENSATZ" --max_workers "${EVAL_WORKERS:-1}" --instance_ids "${ids[@]}") || {
    echo "Evaluation failed. Retain the artifacts and investigate before retrying." >&2
    if [[ "${CLAW_SINGLE_PASS:-0}" == 1 ]]; then exit 1; fi
  }
  if [ "${BILDER_BEHALTEN:-1}" = 0 ]; then
    bash "$HIER/images.sh" "$teil" --entfernen
  fi
done

python3 "$HIER/scoring.py" "$RUN_ID" "$INSTANZEN" --bench "$CLAW_BENCH" --work "$SWEBENCH_WORK_DIR"
