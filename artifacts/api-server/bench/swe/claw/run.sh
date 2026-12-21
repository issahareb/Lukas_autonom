#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Historical shell runner. Use fixed.py for a sealed comparison.
# bash run.sh RUN [instance-file] [--model MODEL] [--reasoning_effort LEVEL] [--max_turns N]
# Defaults to a single pass on a fresh ID. Legacy retry is limited to the
# historical adapter and requires CLAW_LEGACY_RETRY=1 and CLAW_SINGLE_PASS=0.
set -euo pipefail
umask 077
RUN_ID="${1:?run_id}"
HERE="$(cd "$(dirname "$0")" && pwd -P)"
source "$HERE/paths.sh"
require_unreserved_shell_run "$RUN_ID"
for path in "$CLAW_ROOT/elsewhere/$RUN_ID" "$CLAW_ROOT/anderswo/$RUN_ID"; do
  if [[ -e "$path" || -L "$path" ]]; then
    stop_shell_run "Run ID assigned to another host."
  fi
done
INSTANCES="${2:-$HERE/mini10.txt}"
shift $(( $# >= 2 ? 2 : 1 ))
export CLAW_SINGLE_PASS="${CLAW_SINGLE_PASS-1}"
export CLAW_LEGACY_RETRY="${CLAW_LEGACY_RETRY-0}"
export SWE_NETWORK_WHITELIST="${SWE_NETWORK_WHITELIST:-off}"
export SWEBENCH_NAMESPACE="${SWEBENCH_NAMESPACE-swebench}"
if [[ -n "${HTTPS_PROXY:-}" ]]; then export NODE_USE_ENV_PROXY="${NODE_USE_ENV_PROXY:-1}"; fi
[[ -x "$CLAW_PYTHON" && -x "$SWEBENCH_VENV/bin/python" && -s "$LUKAS_CODER" ]] ||
  stop_shell_run "Check CLAW_PYTHON, SWEBENCH_VENV and LUKAS_CODER. See claw/README.md."
command -v flock > /dev/null || stop_shell_run "Missing flock. Use a Linux benchmark host."
[[ -s "$INSTANCES" ]] || stop_shell_run "Missing or empty instance list."
INSTANCES="$(absolute_path "$INSTANCES")"
awk 'NF && ($0 !~ /^[a-z0-9][a-z0-9_.-]*$/ || seen[$0]++) { exit 1 } NF { count++ } END { if (!count) exit 1 }' "$INSTANCES" ||
  stop_shell_run "Invalid or duplicate instance ID."
[[ "$CLAW_SINGLE_PASS" =~ ^[01]$ && "$CLAW_LEGACY_RETRY" =~ ^[01]$ ]] ||
  stop_shell_run "CLAW_SINGLE_PASS and CLAW_LEGACY_RETRY must be 0 or 1."
if [[ "$CLAW_SINGLE_PASS" == 0 && "$CLAW_LEGACY_RETRY" != 1 ]]; then
  stop_shell_run "Historical retries require CLAW_LEGACY_RETRY=1."
fi
BATCH_SIZE="${CLAW_BATCH_SIZE-${STAPEL:-0}}"
DATASET="${CLAW_DATASET-${DATENSATZ:-verified}}"
KEEP_IMAGES="${CLAW_KEEP_IMAGES-${BILDER_BEHALTEN:-1}}"
NETWORK_CA="${CLAW_NETWORK_CA-${NETZ_CA:-off}}"
[[ "$BATCH_SIZE" =~ ^(0|[1-9][0-9]{0,5})$ && "$DATASET" =~ ^(verified|multilingual)$ &&
   "$KEEP_IMAGES" =~ ^[01]$ ]] || stop_shell_run "Invalid batch size, dataset or image retention setting."
[[ "$NETWORK_CA" == off || -s "$NETWORK_CA" ]] || stop_shell_run "Missing CLAW_NETWORK_CA file."
require_positive_count CLAW_WORKERS "${CLAW_WORKERS-1}"
require_positive_count EVAL_WORKERS "${EVAL_WORKERS-1}"
require_positive_count CLAW_TIMEOUT "${CLAW_TIMEOUT-3600}"

# In particular, never accept --run_id, --no_resume or --instance_file overrides.
args=("$@")
declare -A seen=()
for ((i = 0; i < $#; i += 2)); do
  [[ "${args[i]}" =~ ^--(model|reasoning_effort|max_turns)$ && -n "${args[i+1]:-}" && "${args[i+1]}" != -* ]] ||
    stop_shell_run "Use only --model, --max_turns and --reasoning_effort followed by a value."
  option="${args[i]}"
  value="${args[i+1]}"
  [[ ! -v "seen[$option]" ]] || stop_shell_run "Repeated option $option."
  seen[$option]=1
  case "$option" in
    --max_turns) require_positive_count "$option" "$value" ;;
    --reasoning_effort) [[ "$value" =~ ^(low|medium|high|xhigh)$ ]] || stop_shell_run "Invalid reasoning effort." ;;
  esac
done

ROOT="$CLAW_BENCH/artifacts/$RUN_ID"
REPORTS="$SWEBENCH_WORK_DIR/logs/run_evaluation/$RUN_ID"
mkdir -p "$CLAW_BENCH/artifacts" "$SWEBENCH_WORK_DIR"
if [[ "$CLAW_SINGLE_PASS" == 1 ]]; then
  [[ ! -e "$REPORTS" ]] && mkdir "$ROOT" || stop_shell_run "This run ID already has evidence."
else
  mkdir -p "$ROOT"
fi
# Share the directory lock with fixed.py. A second check closes the race
# between argument validation, reserving a new ID and a concurrent preparation.
exec 8<"$ROOT"
flock -n 8 || stop_shell_run "Another process holds this run ID."
require_unreserved_shell_run "$RUN_ID"
if [[ "$CLAW_SINGLE_PASS" == 1 ]]; then
  [[ ! -e "$REPORTS" ]] || stop_shell_run "This run ID already has evaluations."
  mkdir "$ROOT/.shell-pass" "$SWEBENCH_WORK_DIR/.shell-pass-$RUN_ID"
else
  [[ ! -L "$ROOT/.historical-run" ]] || stop_shell_run "Linked historical run marker."
  mkdir -p "$ROOT/.historical-run"
fi
TEMP="$(mktemp -d)"
trap 'rm -rf -- "$TEMP"' EXIT
awk 'NF { print }' "$INSTANCES" > "$TEMP/all"
if [[ "$CLAW_SINGLE_PASS" == 0 ]]; then
  python3 "$HERE/cleanup.py" "$ROOT" validate
fi
# Use cached images first, without changing the order within each group.
: > "$TEMP/local"
: > "$TEMP/other"
while read -r id; do
  if docker image inspect "sweb.eval.x86_64.$id:latest" >/dev/null 2>&1; then
    echo "$id" >> "$TEMP/local"
  else
    echo "$id" >> "$TEMP/other"
  fi
done < "$TEMP/all"
cat "$TEMP/local" "$TEMP/other" > "$TEMP/list"
if [[ "$BATCH_SIZE" == 0 ]]; then BATCH_SIZE=$(wc -l < "$TEMP/list"); fi
split -l "$BATCH_SIZE" -d -a 5 "$TEMP/list" "$TEMP/batch-"
for part in "$TEMP"/batch-*; do
  : > "$TEMP/grade"
  while read -r id; do
    reports=("$REPORTS"/*/"$id/report.json")
    if [[ -e "${reports[0]}" || -L "${reports[0]}" ]]; then
      [[ "$CLAW_SINGLE_PASS" == 0 ]] || stop_shell_run "Unexpected existing report."
      echo "$id" > "$TEMP/one"
      python3 "$HERE/scoring.py" "$RUN_ID" "$TEMP/one" --check-only --require-complete
    else
      echo "$id" >> "$TEMP/grade"
    fi
  done < "$part"
  [[ -s "$TEMP/grade" ]] || continue
  mapfile -t ids < "$TEMP/grade"
  echo "Batch ${part##*-}, ${#ids[@]} instances"
  if [[ "$CLAW_SINGLE_PASS" == 1 ]]; then
    cp "$TEMP/grade" "$TEMP/infer"
  else
    python3 "$HERE/cleanup.py" "$ROOT" pending "$TEMP/grade" > "$TEMP/infer"
  fi
  bash "$HERE/images.sh" "$TEMP/grade"
  if [[ "$NETWORK_CA" != off ]]; then bash "$HERE/network-ca.sh" "$TEMP/grade" "$NETWORK_CA"; fi
  if [[ -s "$TEMP/infer" ]]; then
    (cd "$CLAW_BENCH" && "$CLAW_PYTHON" run_infer.py --claw lukas --dataset "$DATASET" --run_id "$RUN_ID" \
      --instance_file "$TEMP/infer" --timeout "${CLAW_TIMEOUT:-3600}" --workers "${CLAW_WORKERS:-1}" "$@")
  fi
  if [[ "$CLAW_SINGLE_PASS" == 0 ]]; then
    python3 "$HERE/cleanup.py" "$ROOT" predictions
  fi
  (cd "$CLAW_BENCH" && "$CLAW_PYTHON" run_eval.py --run_id "$RUN_ID" --dataset "$DATASET" \
      --max_workers "${EVAL_WORKERS:-1}" --instance_ids "${ids[@]}") || {
    echo "Evaluation failed. Retain the artifacts and investigate before continuing." >&2
    exit 1
  }
  if [[ "$CLAW_SINGLE_PASS" == 1 ]]; then
    python3 "$HERE/scoring.py" "$RUN_ID" "$TEMP/grade" --check-only --require-complete || exit 1
  fi
  if [[ "$KEEP_IMAGES" == 0 ]]; then bash "$HERE/images.sh" "$TEMP/grade" --remove; fi
done
python3 "$HERE/scoring.py" "$RUN_ID" "$INSTANCES"
