#!/usr/bin/env bash
# Runs Lukas on Claw-SWE-Bench (inference + official evaluation).
#   bash lauf.sh <run_id> [instance_file] [extra run_infer.py args...]
#
# Environment (defaults in brackets):
#   CLAW_BENCH        Claw-SWE-Bench checkout          [/home/user/bench/claw-swe-bench]
#   CLAW_PYTHON       python for run_infer/run_eval     [$CLAW_BENCH/../runner-env/bin/python]
#   SWEBENCH_VENV     venv with swebench installed      [$CLAW_BENCH/../swe-bench-env]
#   SWEBENCH_WORK_DIR harness working dir (logs)        [$CLAW_BENCH/../work]
#   LUKAS_MODEL_CODE  model spec for the coder, e.g. openai:<model> or local:<model>
#   CLAW_WORKERS      parallel instances                [1]
#   CLAW_TIMEOUT      seconds per instance              [3600]
#   SWEBENCH_NAMESPACE image namespace for evaluation    [swebench] ("" rebuilds images)
# Requires swebench 4.x in SWEBENCH_VENV (5.x dropped --namespace).
# Tools run inside the task container via docker exec; the model is called
# from the host, so SWE_NETWORK_WHITELIST defaults to "off" (no egress needed).
set -euo pipefail
RUN_ID="${1:?run_id}"
HIER="$(cd "$(dirname "$0")" && pwd)"
INSTANZEN="${2:-$HIER/mini10.txt}"
shift $(( $# >= 2 ? 2 : 1 ))
CLAW_BENCH="${CLAW_BENCH:-/home/user/bench/claw-swe-bench}"
CLAW_PYTHON="${CLAW_PYTHON:-$CLAW_BENCH/../runner-env/bin/python}"
export SWEBENCH_VENV="${SWEBENCH_VENV:-$CLAW_BENCH/../swe-bench-env}"
export SWEBENCH_WORK_DIR="${SWEBENCH_WORK_DIR:-$CLAW_BENCH/../work}"
export SWE_NETWORK_WHITELIST="${SWE_NETWORK_WHITELIST:-off}"
# Evaluate with the published prebuilt images (pulled by bilder.sh).
export SWEBENCH_NAMESPACE="${SWEBENCH_NAMESPACE:-swebench}"
export LUKAS_CODER="${LUKAS_CODER:-$CLAW_BENCH/lukas/lukas-coder.mjs}"
# Node's fetch ignores HTTPS_PROXY unless told otherwise (Node >= 22.21).
if [ -n "${HTTPS_PROXY:-}" ]; then export NODE_USE_ENV_PROXY="${NODE_USE_ENV_PROXY:-1}"; fi
mkdir -p "$SWEBENCH_WORK_DIR"
INSTANZEN="$(cd "$(dirname "$INSTANZEN")" && pwd)/$(basename "$INSTANZEN")"

bash "$HIER/bilder.sh" "$INSTANZEN"
cd "$CLAW_BENCH"
"$CLAW_PYTHON" run_infer.py --claw lukas --dataset verified --run_id "$RUN_ID" \
  --instance_file "$INSTANZEN" --timeout "${CLAW_TIMEOUT:-3600}" --workers "${CLAW_WORKERS:-1}" "$@"
"$CLAW_PYTHON" run_eval.py --run_id "$RUN_ID" --dataset verified
