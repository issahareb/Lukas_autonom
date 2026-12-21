#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Source before changing directories. Explicit per-path settings take precedence.
: "${CLAW_BENCH:=${CLAW_ROOT:-$HOME/bench}/claw-swe-bench}"
if [[ ! -d "$CLAW_BENCH" ]]; then
  printf 'Missing checkout at %s. Set CLAW_BENCH to the TokenRhythm/claw-swe-bench directory.\n' "$CLAW_BENCH" >&2
  exit 2
fi
CLAW_BENCH="$(cd "$CLAW_BENCH" && pwd -P)" || exit 2
CLAW_ROOT="${CLAW_ROOT:-$(dirname "$CLAW_BENCH")}"
absolute_path() { case "$1" in /*) printf '%s\n' "$1" ;; *) printf '%s/%s\n' "$PWD" "$1" ;; esac; }
CLAW_ROOT="$(absolute_path "$CLAW_ROOT")"
CLAW_PYTHON="$(absolute_path "${CLAW_PYTHON:-$CLAW_ROOT/runner-env/bin/python}")"
SWEBENCH_VENV="$(absolute_path "${SWEBENCH_VENV:-$CLAW_ROOT/swe-bench-env}")"
SWEBENCH_WORK_DIR="$(absolute_path "${SWEBENCH_WORK_DIR:-$CLAW_ROOT/work}")"
LUKAS_CODER="$(absolute_path "${LUKAS_CODER:-$CLAW_BENCH/lukas/lukas-coder.mjs}")"
export CLAW_BENCH CLAW_ROOT CLAW_PYTHON SWEBENCH_VENV SWEBENCH_WORK_DIR LUKAS_CODER

stop_shell_run() {
  printf '%s\n' "$1" >&2
  exit 2
}

require_unreserved_shell_run() {
  local id="$1" root="$CLAW_BENCH/artifacts/$1" path
  [[ "$id" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$ && "$id" != synthetic-pilot ]] ||
    stop_shell_run "Invalid or reserved run ID."
  for path in "$CLAW_BENCH/artifacts" "$root" "$SWEBENCH_WORK_DIR" "$SWEBENCH_WORK_DIR/logs" \
              "$SWEBENCH_WORK_DIR/logs/run_evaluation" "$SWEBENCH_WORK_DIR/logs/run_evaluation/$id"; do
    [[ ! -L "$path" ]] || stop_shell_run "Refusing a linked run directory."
  done
  for path in "$root/.guard.lock" "$root/contract.json" "$root/.shell-pass" \
              "$SWEBENCH_WORK_DIR/.frozen-$id" "$SWEBENCH_WORK_DIR/.shell-pass-$id"; do
    [[ ! -e "$path" && ! -L "$path" ]] || stop_shell_run "Run ID reserved. Preserve both workspaces."
  done
}

require_positive_count() {
  [[ "$2" =~ ^[1-9][0-9]{0,5}$ ]] || stop_shell_run "$1 must be an integer from 1 to 999999."
}
