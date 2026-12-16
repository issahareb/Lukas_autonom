# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Fresh offline inference server for development tasks only."""
from contextlib import contextmanager
import http.client
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time

from stage import digest

# Offline development only. Never infer the profile from a filename and never
# substitute weights when a run is resumed.
PROFILES = {
    "qwen3-0.6b": "9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031",
    "qwen3-4b-instruct-2507": "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597",
    "qwen3.5-9b": "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8",
}
MODEL = os.environ.get("PAW_LOCAL_PROFILE", "qwen3-0.6b")
if MODEL not in PROFILES:
    raise ValueError("Unknown offline development profile")
WEIGHTS = PROFILES[MODEL]


@contextmanager
def local_model():
    server = Path(os.environ["PAW_LLAMA_SERVER"]).resolve(strict=True)
    model = Path(os.environ["PAW_GGUF"]).resolve(strict=True)
    if digest(model) != WEIGHTS:
        raise ValueError("Unexpected local model")
    with tempfile.TemporaryDirectory() as tmp:
        key = secrets.token_hex(32)
        secret = Path(tmp) / "key"
        secret.write_text(key)
        secret.chmod(0o600)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        proc = subprocess.Popen([
            server, "--offline", "--no-webui", "--log-disable", "--no-cache-prompt",
            "--api-key-file", secret, "--host", "127.0.0.1", "--port", str(port),
            "-m", model, "--alias", MODEL, "--jinja", "--reasoning", "off",
            "-c", "8192", "-np", "1", "-t", "8", "--temp", "0", "--seed", "42",
        ], cwd=tmp, env=dict(HOME=tmp, PATH="/usr/bin:/bin", LD_LIBRARY_PATH=str(server.parent)),
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(150):
                if proc.poll() is not None:
                    raise RuntimeError("Local inference stopped")
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=1)
                try:
                    conn.request("GET", "/v1/models", headers={"Authorization": "Bearer " + key})
                    response = conn.getresponse()
                    if response.status == 200 and [m["id"] for m in json.load(response)["data"]] == [MODEL]:
                        break
                except OSError:
                    pass
                finally:
                    conn.close()
                time.sleep(.2)
            else:
                raise TimeoutError("Local inference not ready")
            yield dict(LUKAS_LOCAL_BASE_URL=f"http://127.0.0.1:{port}/v1", LUKAS_LOCAL_API_KEY=key)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
