# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Run the paired pilot with an isolated database and a minimal environment."""
from pathlib import Path
import argparse
import os
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent / "paw"))
from database import ROOT, database

parser = argparse.ArgumentParser()
parser.add_argument("report", type=Path)
parser.add_argument("--allow-paid", action="store_true")
parser.add_argument("--reverse", action="store_true", help="Counterbalance a paired replication")
parser.add_argument("--portfolio", action="store_true", help="Run the separate linked business workflow study")
args = parser.parse_args()
env = dict(PATH=os.environ["PATH"], TZ="UTC", NODE_ENV="production")
if args.reverse:
    if args.portfolio:
        parser.error("The portfolio uses a balanced three-arm design")
    env["GROK_REVERSE_PAIR"] = "1"
if args.allow_paid:
    # Keep managed HTTP secret substitution and TLS trust in the controller only.
    for key in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY",
                "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"):
        if key in os.environ:
            env[key] = os.environ[key]
    env["NODE_USE_ENV_PROXY"] = "1"
    for key in ("XAI_API_KEY", "GROK_BUDGET_MICROUSD"):
        if not os.environ.get(key):
            parser.error("Missing " + key)
        env[key] = os.environ[key]
if args.report.exists():
    parser.error("Choose a new report file")
if not os.environ.get("PAW_PG_BIN"):
    parser.error("Set PAW_PG_BIN to a PostgreSQL bin directory")
with tempfile.TemporaryDirectory() as home, database() as url:
    env.update(HOME=home, DATABASE_URL=url)
    script = "study.mjs" if args.portfolio else "pilot.mjs"
    cmd = ["node", "--import", "tsx", str(here / script), str(args.report.resolve())]
    if args.allow_paid:
        cmd.append("--allow-paid")
    result = subprocess.run(cmd, env=env, cwd=ROOT, timeout=3600)
    sys.exit(result.returncode)
