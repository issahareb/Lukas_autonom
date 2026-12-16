#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
# Applies the "--claw lukas" contribution to a claw-swe-bench checkout, as a PR.
#   bash pr.sh /path/to/claw-swe-bench
# Idempotent. Unlike ../install.sh it builds nothing and leaves evaluate.py
# alone: in the target, lukas/setup.sh builds the bundle from Lukas' own
# (AGPL-3.0) repository, so no Lukas code is copied into the MIT repository
# beyond the adapter, which is offered under the target repository's licence.
set -euo pipefail
ZIEL="$(cd "${1:?path to claw-swe-bench checkout}" && pwd)"
HIER="$(cd "$(dirname "$0")" && pwd)"
[ -f "$ZIEL/claw_swebench/claws/__init__.py" ] || { echo "not a claw-swe-bench checkout: $ZIEL" >&2; exit 1; }

mkdir -p "$ZIEL/lukas"
cp "$HIER/../lukas.py" "$ZIEL/claw_swebench/claws/lukas.py"
cp "$HIER/setup.sh" "$ZIEL/lukas/setup.sh"
chmod +x "$ZIEL/lukas/setup.sh"
printf '# Built by setup.sh\nsrc/\nlukas-coder.mjs\nlukas-coder.commit\n' > "$ZIEL/lukas/.gitignore"
cp "$HIER/test_lukas_adapter.py" "$ZIEL/tests/test_lukas_adapter.py"

python3 - "$ZIEL" <<'PY'
import sys, pathlib
root = pathlib.Path(sys.argv[1])

def edit(rel, pairs):
    p = root / rel
    s = p.read_text()
    for old, new, done in pairs:
        if done in s:
            continue
        if old not in s:
            sys.exit(f"{rel}: anchor not found (upstream changed?): {old[:60]!r}")
        s = s.replace(old, new, 1)
    p.write_text(s)

edit("claw_swebench/claws/__init__.py", [
    ("from claw_swebench.claws.hermes import HermesAdapter\n",
     "from claw_swebench.claws.hermes import HermesAdapter\nfrom claw_swebench.claws.lukas import LukasAdapter\n",
     "import LukasAdapter"),
    ('    "dsh": DSHAdapter,\n}', '    "dsh": DSHAdapter,\n    "lukas": LukasAdapter,\n}', '"lukas": LukasAdapter'),
    ('    if name == "dsh" and reasoning_effort:', '    if name in ("dsh", "lukas") and reasoning_effort:',
     'name in ("dsh", "lukas")'),
])

edit("claw_swebench/config.py", [
    ('    "dsh":      {"model": "deepseek/deepseek-v4.1-flash", "timeout": 3600, "max_turns": 300},\n',
     '    "dsh":      {"model": "deepseek/deepseek-v4.1-flash", "timeout": 3600, "max_turns": 300},\n'
     '    "lukas":    {"model": "deepseek/deepseek-v4.1-flash", "timeout": 3600, "max_turns": 300},\n',
     '"lukas":'),
])

edit("README.md", [
    # supported claws
    ("| `dsh` | Python venv (`deepseek_harness`) | bind-mount standalone Python + venv + supplied runner | `--model` + rendered provider patch |\n",
     "| `dsh` | Python venv (`deepseek_harness`) | bind-mount standalone Python + venv + supplied runner | `--model` + rendered provider patch |\n"
     "| `lukas` | Node.js bundle ([L.U.K.A.S.](https://github.com/issahareb/Lukas_autonom), built by `lukas/setup.sh`) | none: the agent loop runs on the host, its tools run in the container via `docker exec` | `--model` (OpenRouter slug or `provider:model`) |\n",
     "| `lukas` |"),
    # install section: env vars
    ("| `DSH_ENV_PATH` | `/opt/dsh-env` (must provide `deepseek_harness`) | dsh |\n",
     "| `DSH_ENV_PATH` | `/opt/dsh-env` (must provide `deepseek_harness`) | dsh |\n"
     "| `LUKAS_CODER` / `LUKAS_NODE_BIN` | `lukas/lukas-coder.mjs` / `node` | lukas |\n",
     "`LUKAS_CODER`"),
    ("with that interpreter so they run inside any container.\n",
     "with that interpreter so they run inside any container.\n\n"
     "Lukas is built once with `bash lukas/setup.sh` (needs git, Node.js >= 20,\n"
     "npm >= 10 and the Docker CLI on the host). It fetches Lukas from its own\n"
     "repository (AGPL-3.0, not vendored here) at `LUKAS_REF` (default `main`;\n"
     "pin a commit for reproducible runs), builds `lukas/lukas-coder.mjs` and\n"
     "records the commit in `lukas/lukas-coder.commit`. `LUKAS_REPO` points it at\n"
     "a fork or a local checkout.\n",
     "bash lukas/setup.sh"),
    # configure section
    ("Only `OPENROUTER_API_KEY` is in the shared key-forwarding list.",
     "Lukas reads the same two variables (as `LUKAS_LOCAL_BASE_URL` /\n"
     "`LUKAS_LOCAL_API_KEY`, unless those are set) and calls the model from the\n"
     "host, so its task container needs no network access at all.\n"
     "Only `OPENROUTER_API_KEY` is in the shared key-forwarding list.",
     "Lukas reads the same two variables"),
    # run options
    ("- `--claw {openclaw,hermes,nanobot,zeroclaw,generic,dsh}` — which harness.",
     "- `--claw {openclaw,hermes,nanobot,zeroclaw,generic,dsh,lukas}` — which harness.",
     "generic,dsh,lukas}"),
    ("- `--reasoning_effort VALUE` — DSH only: forwarded to the supplied runner\n"
     "  (default `xhigh`). DSH uses the supplied model-specific provider patches;\n"
     "  its runner does not enforce `--max_turns`.\n",
     "- `--reasoning_effort VALUE` — DSH and Lukas. DSH: forwarded to the supplied\n"
     "  runner (default `xhigh`). DSH uses the supplied model-specific provider\n"
     "  patches; its runner does not enforce `--max_turns`. Lukas: one fixed effort\n"
     "  (`low`, `medium`, `high` or `xhigh`) for every model call; without it Lukas\n"
     "  sends none and raises it to `high` only after failed rounds.\n",
     "DSH and Lukas."),
])
print("lukas claw applied to", root)
PY
