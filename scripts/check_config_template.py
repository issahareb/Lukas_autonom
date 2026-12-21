# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Check the tracked example without loading .env, credentials or application code."""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "lib/lukas-core/src/model"
TEMPLATE = (ROOT / ".env.example").read_text(encoding="utf-8")
errors = []


def require(ok, label):
    if not ok:
        errors.append(label)


settings = {}
for position, line in enumerate(TEMPLATE.splitlines(), start=1):
    if line.startswith("#") or not line.strip():
        continue
    name, separator, value = line.partition("=")
    require(separator and re.fullmatch(r"[A-Z][A-Z0-9_]*", name), f"Invalid setting at line {position}")
    require(name not in settings, f"Duplicate setting at line {position}")
    settings[name] = value

# Check claims against the profile tables used by the shared model client.
router = (MODEL / "model-router.ts").read_text(encoding="utf-8")
client = (MODEL / "model-client.ts").read_text(encoding="utf-8")
defaults = router.split("const MODEL_DEFAULTS:", 1)[1].split("};", 1)[0]
limits = client.split("const OUTPUT_LIMITS:", 1)[1].split("};", 1)[0]
profile_values = dict(re.findall(r'(\w+): "([^"]+)"', defaults))
token_caps = dict(re.findall(r"(\w+): (\d+)", limits))
require(profile_values and profile_values.keys() == token_caps.keys(), "Profile tables diverged")
dynamic = set()
for profile, model in profile_values.items():
    label = profile.upper()
    for prefix in ("LUKAS_MODEL_", "LUKAS_MODEL_FALLBACK_", "LUKAS_MAX_OUTPUT_TOKENS_"):
        dynamic.add(prefix + label)
    require(f"# {label} {model} {token_caps.get(profile)}" in TEMPLATE.splitlines(),
            f"Review default route and output limit for {label}")
require(dynamic <= settings.keys(), "Missing profile settings")

source = "\n".join(p.read_text(encoding="utf-8")
                   for base in ("artifacts/api-server/src", "lib/lukas-core/src", "lib/db/src",
                                "services/browser", "scripts")
                   for p in (ROOT / base).rglob("*")
                   if p.suffix in (".mjs", ".cjs", ".ts", ".sh")
                   and "node_modules" not in p.parts and "locales" not in p.parts
                   and not p.name.endswith((".test.ts", ".test.mjs")))
tokens = set(re.findall(r"\b[A-Z][A-Z0-9_]+\b", source))
require(settings.keys() <= tokens | dynamic,
        "An active setting has no source reference. Check for retired keys or computed names.")
for key, value in {
    "LUKAS_HOST_APPROVAL": "true", "LUKAS_HOST_EXECUTOR_ENABLED": "false",
    "LUKAS_DIRECT_SSH_COMMANDS": "false",
    "LUKAS_EXECUTION_BACKEND": "docker", "LUKAS_CROSS_PROVIDER": "false",
    "LUKAS_API_TOKEN": "", "ELEVENLABS_AGENT_ID": "", "LUKAS_TELEFON_STRENG": "true",
    "LUKAS_PUBLIC_MODEL": "", "LUKAS_PUBLIC_FALLBACK_MODEL": "",
}.items():
    require(settings.get(key) == value, f"Review example default for {key}")
require("LUKAS_EMAIL_APPROVAL" not in settings, "No email override exists in the tool policy")
for page in ("docs/architecture-decisions.de.md", "docs/operations/README.de.md", "docs/operations/README.md"):
    require("LUKAS_EMAIL_APPROVAL" not in (ROOT / page).read_text(encoding="utf-8"),
            f"Retired email override in {page}")
if errors:
    for label in errors:
        print("FAIL ", label, file=sys.stderr)
    raise SystemExit(1)
print(f"PASS  {len(settings)} example settings and {len(profile_values)} model defaults checked offline")
