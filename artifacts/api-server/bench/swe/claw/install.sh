#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Registers the Lukas adapter in a Claw-SWE-Bench checkout and copies the coder bundle.
#   bash install.sh /path/to/claw-swe-bench
set -euo pipefail
ZIEL="${1:?path to claw-swe-bench checkout}"
HIER="$(cd "$(dirname "$0")" && pwd)"
node "$HIER/../build-coder.mjs" >/dev/null
mkdir -p "$ZIEL/lukas"
cp "$HIER/../dist/lukas-coder.mjs" "$ZIEL/lukas/lukas-coder.mjs"
cp "$HIER/lukas.py" "$ZIEL/claw_swebench/claws/lukas.py"
python3 - "$ZIEL" <<'PY'
import re, sys, pathlib
root = pathlib.Path(sys.argv[1])
init = root / "claw_swebench/claws/__init__.py"
s = init.read_text()
if "LukasAdapter" not in s:
    s = s.replace("from claw_swebench.claws.zeroclaw import ZeroClawAdapter",
                  "from claw_swebench.claws.zeroclaw import ZeroClawAdapter\nfrom claw_swebench.claws.lukas import LukasAdapter")
    s = s.replace('    "dsh": DSHAdapter,\n}', '    "dsh": DSHAdapter,\n    "lukas": LukasAdapter,\n}')
# --reasoning_effort reaches Lukas as well (upstream passes it to dsh only).
s = s.replace('    if name == "dsh" and reasoning_effort:', '    if name in ("dsh", "lukas") and reasoning_effort:')
init.write_text(s)
# Same budget as the leaderboard claws: 3600 s and 300 turns per instance.
cfg = root / "claw_swebench/config.py"
c = cfg.read_text()
c = re.sub(r'    "lukas":\s*\{[^}]*\},\n', '', c)
c = c.replace('    "dsh":      {', '    "lukas":    {"model": "lukas-code", "timeout": 3600, "max_turns": 300},\n    "dsh":      {', 1)
cfg.write_text(c)
# Opt-in: SWEBENCH_NAMESPACE=swebench evaluates with the published prebuilt
# images instead of rebuilding base/env images (which needs internet in builds).
# Unset, the upstream behaviour (--namespace "") is unchanged.
ev = root / "claw_swebench/evaluate.py"
e = ev.read_text()
if "SWEBENCH_NAMESPACE" not in e:
    e = e.replace('import logging\n', 'import logging\nimport os\n', 1)
    e = e.replace('"--namespace", "",', '"--namespace", os.environ.get("SWEBENCH_NAMESPACE", ""),', 1)
    ev.write_text(e)
print("Lukas-Adapter registriert in", root)
PY
