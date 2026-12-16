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

MODEL = "qwen3-0.6b"
WEIGHTS = "9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031"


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
