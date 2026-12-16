#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Builds the Lukas coder bundle for --claw lukas from source.
#
#   bash lukas/setup.sh
#
# Lukas is AGPL-3.0 and lives in its own repository; this script fetches and
# builds it instead of vendoring it into this repo. Result: lukas/lukas-coder.mjs
# (the path claw_swebench/claws/lukas.py uses by default; LUKAS_CODER overrides).
#
#   LUKAS_REPO  git URL or local path   (default: https://github.com/issahareb/Lukas_autonom)
#   LUKAS_REF   branch, tag or commit   (default: main; pin a commit for reproducible runs)
#   LUKAS_SRC   checkout directory      (default: lukas/src, gitignored)
#
# Needs git, Node.js >= 20 and npm >= 10 on the host. The agent loop runs on the
# host; only its tools run inside the SWE-bench container.
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
REPO="${LUKAS_REPO:-https://github.com/issahareb/Lukas_autonom}"
REF="${LUKAS_REF:-main}"
SRC="${LUKAS_SRC:-$HIER/src}"

command -v node >/dev/null || { echo "node not found (need >= 20)" >&2; exit 1; }
node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' \
  || { echo "node $(node -v) is too old (need >= 20)" >&2; exit 1; }

if [ ! -d "$SRC/.git" ]; then
  git init --quiet "$SRC"
  git -C "$SRC" remote add origin "$REPO"
fi
git -C "$SRC" remote set-url origin "$REPO"
# Fetch just the one revision (branch, tag or full commit id) ...
if git -C "$SRC" fetch --quiet --depth 1 origin "$REF" 2>/dev/null; then
  git -C "$SRC" checkout --quiet --force --detach FETCH_HEAD
else
  # ... or, for an abbreviated commit id, the history it is in.
  git -C "$SRC" fetch --quiet origin
  git -C "$SRC" checkout --quiet --force --detach "$REF"
fi
COMMIT="$(git -C "$SRC" rev-parse HEAD)"

# Only the API server workspace (and the workspace libraries it links) is needed.
# --ignore-scripts: no install hooks run; the bundle is built explicitly below.
(cd "$SRC" && npm ci --ignore-scripts --no-audit --no-fund --workspace=@workspace/api-server)
(cd "$SRC" && node artifacts/api-server/bench/swe/build-coder.mjs)

cp "$SRC/artifacts/api-server/bench/swe/dist/lukas-coder.mjs" "$HIER/lukas-coder.mjs"
printf '%s\n' "$COMMIT" > "$HIER/lukas-coder.commit"
echo "lukas/lukas-coder.mjs built from $REPO @ $COMMIT"
echo "sha256 $(sha256sum "$HIER/lukas-coder.mjs" | cut -d' ' -f1)"
