#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Historical adaptive runs only. Never use this for a fixed first pass.
set -euo pipefail
umask 077
if [[ "${CLAW_LEGACY_RETRY-0}" != 1 || "${CLAW_SINGLE_PASS-0}" != 0 ]]; then
  echo 'This runner may retry tasks. Only use CLAW_LEGACY_RETRY=1 for historical adaptive runs. Use fixed.py for a comparison.' >&2
  exit 2
fi
export CLAW_SINGLE_PASS=0
HERE="$(cd "$(dirname "$0")" && pwd -P)"
source "$HERE/paths.sh"
VERIFIED_RUN="${CLAW_VERIFIED_RUN-${LAUF50:-lukas-ds-mini50-1}}"
MULTILINGUAL_RUN="${CLAW_MULTILINGUAL_RUN-${LAUF300:-lukas-ds-ml300-1}}"
SUMMARY="${CLAW_SUMMARY_NAME-${NAME:-lukas-ds-350-1}}"
MODEL="${CLAW_MODEL-${MODELL:-local:deepseek/deepseek-v4.1-flash}}"
PASSES="${CLAW_RETRY_PASSES-${DURCHGAENGE:-3}}"
FREE_GB="${CLAW_MIN_FREE_GB-${MIN_FREI_GB:-12}}"
VERIFIED_BATCH="${CLAW_VERIFIED_BATCH-${STAPEL50:-10}}"
MULTILINGUAL_BATCH="${CLAW_MULTILINGUAL_BATCH-${STAPEL300:-6}}"
export CLAW_WORKERS="${CLAW_WORKERS:-2}"
export EVAL_WORKERS="${EVAL_WORKERS:-$CLAW_WORKERS}"
export LUKAS_LOCAL_BASE_URL="${LUKAS_LOCAL_BASE_URL:-https://openrouter.ai/api/v1}"
export LUKAS_LOCAL_API_KEY="${LUKAS_LOCAL_API_KEY:-proxy-injected}"
VERIFIED_LIST="$CLAW_BENCH/config/verified_mini_50.txt"
MULTILINGUAL_LIST="$CLAW_BENCH/config/multilingual_300_instances.txt"
for id in "$VERIFIED_RUN" "$MULTILINGUAL_RUN" "$SUMMARY"; do
  require_unreserved_shell_run "$id"
done
[[ "$VERIFIED_RUN" != "$MULTILINGUAL_RUN" && "$SUMMARY" != "$VERIFIED_RUN" && "$SUMMARY" != "$MULTILINGUAL_RUN" &&
   -s "$VERIFIED_LIST" && -s "$MULTILINGUAL_LIST" ]] ||
  stop_shell_run "Provide distinct run IDs and both upstream task lists."
require_positive_count CLAW_RETRY_PASSES "$PASSES"
require_positive_count CLAW_MIN_FREE_GB "$FREE_GB"
require_positive_count CLAW_VERIFIED_BATCH "$VERIFIED_BATCH"
require_positive_count CLAW_MULTILINGUAL_BATCH "$MULTILINGUAL_BATCH"
parts=("$SUMMARY" --part "$VERIFIED_RUN" "$VERIFIED_LIST" --part "$MULTILINGUAL_RUN" "$MULTILINGUAL_LIST")
# Validate both halves before the first potentially billable operation.
python3 "$HERE/scoring.py" "${parts[@]}" --check-only
for id in "$VERIFIED_RUN" "$MULTILINGUAL_RUN"; do
  python3 "$HERE/cleanup.py" "$CLAW_BENCH/artifacts/$id" validate
done

run_split() {
  local id="$1" list="$2" dataset="$3" size="$4" pass available
  for ((pass = 1; pass <= PASSES; pass++)); do
    if python3 "$HERE/scoring.py" "$id" "$list" --check-only --require-complete; then return 0; fi
    python3 "$HERE/scoring.py" "$id" "$list" --check-only
    available=$(df -B1 --output=avail "$CLAW_BENCH" | tail -1 | tr -dc 0-9)
    [[ -n "$available" ]] && (( available >= FREE_GB * 1073741824 )) ||
      stop_shell_run "Insufficient free space on the dedicated runner."
    echo "Historical pass $pass of $PASSES for $id"
    CLAW_DATASET="$dataset" CLAW_BATCH_SIZE="$size" bash "$HERE/run.sh" "$id" "$list" \
      --model "$MODEL" --max_turns "${MAX_TURNS:-300}"
  done
  python3 "$HERE/scoring.py" "$id" "$list" --check-only --require-complete
}

run_split "$VERIFIED_RUN" "$VERIFIED_LIST" verified "$VERIFIED_BATCH"
python3 "$HERE/scoring.py" "$VERIFIED_RUN" "$VERIFIED_LIST" --require-complete
run_split "$MULTILINGUAL_RUN" "$MULTILINGUAL_LIST" multilingual "$MULTILINGUAL_BATCH"
python3 "$HERE/scoring.py" "${parts[@]}" --require-complete
echo "Both parts have reports. Disclose all attempts and charges."
