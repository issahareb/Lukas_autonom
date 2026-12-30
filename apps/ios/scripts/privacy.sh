#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
set -eu
sourceFile="$SCRIPT_INPUT_FILE_1"
if [[ -n "${LUKAS_CLOUD:-}" ]]; then
  sourceFile="$SCRIPT_INPUT_FILE_0"
fi
mkdir -p "$(dirname "$SCRIPT_OUTPUT_FILE_0")"
cat "$sourceFile" >"$SCRIPT_OUTPUT_FILE_0"
