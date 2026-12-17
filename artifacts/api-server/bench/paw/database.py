# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Private per-task Postgres cluster. No TCP listener or inherited DB URL."""
from contextlib import contextmanager
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import time
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[4]


@contextmanager
def database():
    binary = Path(os.environ["PAW_PG_BIN"]).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="paw-pg-", dir="/tmp") as tmp:
        base = Path(tmp)
        password = secrets.token_hex(32)
        secret = base / "pw"
        secret.write_text(password)
        secret.chmod(0o600)
        env = dict(PATH=os.environ["PATH"], HOME=tmp, LANG="C", TZ="UTC", npm_config_offline="true")
        options = dict(cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        data = base / "data"
        subprocess.run([binary / "initdb", "-D", data, "-U", "qa", "--auth=scram-sha-256",
                        "--pwfile", secret, "--locale=C", "-E", "UTF8"], **options, timeout=30, check=True)
        secret.unlink()
        pg = subprocess.Popen([binary / "postgres", "-D", data, "-h", "", "-k", tmp,
                               "-c", "unix_socket_permissions=0700"], **options)
        try:
            for _ in range(200):
                if pg.poll() is not None:
                    raise RuntimeError("Private database stopped")
                if (base / ".s.PGSQL.5432").is_socket() and "ready" in (data / "postmaster.pid").read_text():
                    break
                time.sleep(0.05)
            else:
                raise TimeoutError("Database not ready")
            env["DATABASE_URL"] = f"postgresql://qa:{password}@localhost/postgres?host={quote(tmp, safe='')}"
            subprocess.run(["node", "lib/db/deploy.mjs"], **options, timeout=60, check=True)
            yield env["DATABASE_URL"]
        finally:
            if pg.poll() is None:
                pg.terminate()
            pg.wait(timeout=20)
