# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Integration test against a disposable migrated cluster and local HTTP fixture."""
import os
import subprocess
import tempfile

from database import database, ROOT

if __name__ == "__main__":
    with database() as url, tempfile.TemporaryDirectory() as home:
        env = dict(PATH=os.environ["PATH"], HOME=home, DATABASE_URL=url)
        subprocess.run(["node", "--import", "tsx", "artifacts/api-server/scripts/check-reservierung.ts"],
                       cwd=ROOT, env=env, timeout=60, check=True)
