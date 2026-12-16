"""Two reviewed offline tasks. Never load arbitrary graders from a checkout."""
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.parse import urlparse

from isolated import grade

ROOT = Path(__file__).resolve().parents[4]
TASKS = {
    "T033": "25e5826db387035fd9bd5a967e272a370e2077cf7f17bfd85e3ca1169cc37d0d",
    "T054": "fee2a68b3af20a2d1f155a16e36fa7b916e39254c47d70fef9e80c5392248bef",
}


def transcript(prompt, trace):
    events = []

    def add(role, **item):
        events.append(dict(type="message", message=dict(role=role, content=[item])))

    add("user", type="text", text=prompt)
    for step in trace["steps"]:
        add("assistant", type="toolCall", name=step["tool"], arguments=step["input"])
        add("toolResult", type="text", text=step["result"])
    add("assistant", type="text", text=trace["answer"])
    return events


def run(repo, out):
    db = urlparse(os.environ["DATABASE_URL"])
    endpoint = urlparse(os.environ["LUKAS_LOCAL_BASE_URL"])
    if (endpoint.scheme != "http" or endpoint.hostname != "127.0.0.1" or not endpoint.port
            or endpoint.username is not None or endpoint.query or endpoint.fragment
            or endpoint.path.rstrip("/") not in ("", "/v1")):
        raise ValueError("Require a local loopback model")
    if (db.scheme not in ("postgres", "postgresql") or db.hostname != "127.0.0.1"
            or not re.fullmatch(r"/qa_[A-Za-z0-9_]+", db.path) or db.query or db.fragment):
        raise ValueError("Require a fresh local QA database")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    model = "local:" + os.environ["PAW_MODEL"]
    env = {k: os.environ[k] for k in ("PATH", "HOME", "DATABASE_URL", "LUKAS_LOCAL_BASE_URL")}
    env.update(TZ="UTC", LUKAS_MODEL_GENERAL=model, LUKAS_MODEL_FALLBACK_GENERAL=model,
               LUKAS_MAX_TOOL_ROUNDS="6", LUKAS_TURN_TOKEN_BUDGET="20000")
    if "LUKAS_LOCAL_API_KEY" in os.environ:
        env["LUKAS_LOCAL_API_KEY"] = os.environ["LUKAS_LOCAL_API_KEY"]
    for task, digest in TASKS.items():
        path, = (repo / "data/pawbench-v1.0/tasks").glob(task + "_*.md")
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("Unreviewed task version")
        text = data.decode()
        prompt = text.split("## Prompt\n", 1)[1].split("\n## Expected Behavior", 1)[0].strip()
        with tempfile.TemporaryDirectory() as tmp:
            workspace = Path(tmp)
            (workspace / "prompt.txt").write_text(prompt)
            subprocess.run([ROOT / "node_modules/.bin/tsx", Path(__file__).with_name("turn.ts"), tmp],
                           cwd=ROOT, timeout=300, env=env, check=True)
            trace = json.loads((workspace / "trace.json").read_text())
            if not trace["models"] or set(trace["models"]) != {model}:
                raise RuntimeError("Model changed or missing")
            scores = grade(repo, task, workspace / "files", transcript(prompt, trace))
            report = dict(task=task, sha256=digest, model=model, rounds=len(trace["models"]),
                          files=trace["files"], milliseconds=trace["ms"], checks=scores)
            (out / (task + ".json")).write_text(json.dumps(report, indent=2) + "\n")
            print(task, len(scores), "checks", flush=True)


if __name__ == "__main__":
    run(Path(sys.argv[1]), Path(sys.argv[2]))
