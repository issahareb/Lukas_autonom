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
