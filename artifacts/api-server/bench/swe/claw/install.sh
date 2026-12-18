#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Registers the Lukas adapter in a Claw-SWE-Bench checkout and copies the coder bundle.
#   bash install.sh /path/to/claw-swe-bench
set -euo pipefail
CLAW_BENCH="${1:-${CLAW_BENCH:-}}"
HIER="$(cd "$(dirname "$0")" && pwd)"
source "$HIER/paths.sh"
ZIEL="$CLAW_BENCH"
for file in claw_swebench/{config.py,evaluate.py,claws/__init__.py} run_infer.py run_eval.py; do
  [[ -f "$ZIEL/$file" ]] || { echo "Missing $file. Check the upstream revision in claw/README.md." >&2; exit 2; }
done
node "$HIER/../build-coder.mjs" >/dev/null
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
# Same budget as the leaderboard claws: 3600 s and 300 turns per instance.
cfg = root / "claw_swebench/config.py"
c = cfg.read_text()
c = re.sub(r'    "lukas":\s*\{[^}]*\},\n', '', c)
c = c.replace('    "dsh":      {', '    "lukas":    {"model": "lukas-code", "timeout": 3600, "max_turns": 300},\n    "dsh":      {', 1)
# Opt-in: SWEBENCH_NAMESPACE=swebench evaluates with the published prebuilt
# images instead of rebuilding base/env images (which needs internet in builds).
# Unset, the upstream behaviour (--namespace "") is unchanged.
ev = root / "claw_swebench/evaluate.py"
e = ev.read_text()
if "SWEBENCH_NAMESPACE" not in e:
    e = e.replace('import logging\n', 'import logging\nimport os\n', 1)
    e = e.replace('"--namespace", "",', '"--namespace", os.environ.get("SWEBENCH_NAMESPACE", ""),', 1)
# Validate all patches before changing any upstream file. A different checkout
# must never silently discard the requested reasoning effort.
if not all((
    'from claw_swebench.claws.lukas import LukasAdapter' in s,
    '"lukas": LukasAdapter' in s,
    'if name in ("dsh", "lukas") and reasoning_effort:' in s,
    '"lukas":' in c,
    'os.environ.get("SWEBENCH_NAMESPACE", "")' in e,
    'reasoning_effort=args.reasoning_effort' in (root / "run_infer.py").read_text(),
)):
    sys.exit("Unsupported upstream revision. Use the TokenRhythm commit in claw/README.md.")
for file, body in ((init, s), (cfg, c), (ev, e)):
    compile(body, str(file), "exec")
for file, body in ((init, s), (cfg, c), (ev, e)):
    if body != file.read_text():
        file.write_text(body)
PY
mkdir -p "$ZIEL/lukas"
cp "$HIER/../dist/lukas-coder.mjs" "$ZIEL/lukas/lukas-coder.mjs"
cp "$HIER/lukas.py" "$ZIEL/claw_swebench/claws/lukas.py"
printf 'Lukas adapter installed in %s\n' "$ZIEL"
