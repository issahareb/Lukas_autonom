# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline workspace acceptance for every pinned task. No agent or grader."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import time
import uuid

from isolated import DOCKER
from manifest import REV, pilot, tasks
from prepare import inspect_task, write_checkpoint
from stage import dataset, digest, fingerprint, load, workspace

BASE = "python@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016"
# Only fixed code runs. Input content, solutions and tests never become commands.
VERIFY = """
from pathlib import Path
import hashlib,json,os,sys,tarfile
assert os.geteuid()==65534 and os.getegid()==65534
assert not any(Path('.').iterdir())
assert os.statvfs('/').f_flag & os.ST_RDONLY
assert {x.name for x in Path('/sys/class/net').iterdir()} <= {'lo'}
status=dict(line.split(':',1) for line in Path('/proc/self/status').read_text().splitlines() if ':' in line)
assert int(status['CapEff'],16)==0 and int(status['NoNewPrivs'])==1 and int(status['Seccomp'])==2
for name, value in (("memory","536870912"),("cpu","100000 100000"),("pids","32")):
    assert Path('/sys/fs/cgroup',name+'.max').read_text().strip()==value
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
    for member in archive:
        path=Path(member.name)
        assert member.isfile() and not path.is_absolute() and '..' not in path.parts
        assert path==Path('prompt.txt') or path.parts[0]=='files'
        assert not path.exists()
        archive.extract(member,filter='data')
def digest(f):
    with f.open('rb') as data:
        return hashlib.file_digest(data,'sha256').hexdigest()
files={str(f.relative_to('files')):digest(f) for f in Path('files').rglob('*') if f.is_file()}
print(json.dumps(dict(prompt=digest(Path('prompt.txt')),
    inputs=hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest())))
"""


def verify(root):
    name = "lukas-input-" + uuid.uuid4().hex
    cmd = DOCKER + ["run", "--pull=never", "--rm", "-i", "--name", name,
        "--read-only", "--network=none", "--cap-drop=ALL", "--security-opt=no-new-privileges",
        "--user=65534:65534", "--pids-limit=32", "--cpus=1", "--memory=512m", "--memory-swap=512m",
        "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=320m,mode=1777", "--workdir=/tmp",
        "--log-driver=none", BASE, "timeout", "-k", "2", "30", "python", "-IBc", VERIFY]
    with tempfile.TemporaryFile() as raw:
        with tarfile.open(fileobj=raw, mode="w") as archive:
            for path in [root / "prompt.txt", *(root / "files").rglob("*")]:
                if path.is_symlink() or not (path.is_dir() or path.is_file() and path.stat().st_nlink == 1):
                    raise ValueError("Invalid input type")
                if not path.is_dir():
                    info = tarfile.TarInfo(str(path.relative_to(root)))
                    info.size = path.stat().st_size
                    with path.open("rb") as src:
                        archive.addfile(info, src)
        raw.seek(0)
        try:
            proc = subprocess.run(cmd, stdin=raw, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, check=True, timeout=50)
        finally:
            subprocess.run(DOCKER + ["rm", "-f", name], capture_output=True, timeout=15)
    return json.loads(proc.stdout)


def probe(task, assets, backend):
    expected = inspect_task(task, assets, backend)
    if expected["missing"]:
        return dict(status="missing", missing=expected["missing"])
    with workspace(task, assets, backend, expected) as root:
        checked = verify(root)
        if checked != dict(prompt=hashlib.sha256(task.prompt.encode()).hexdigest(), inputs=expected["inputs"]):
            raise ValueError("Sandbox input mismatch")
        return dict(status="verified", files=expected["available"])


def check(repo, out, workers):
    security = subprocess.check_output(DOCKER + ["info", "--format", "{{json .SecurityOptions}}"])
    if "name=rootless" not in json.loads(security):
        raise RuntimeError("Rootless Docker required")
    version = fingerprint({name: digest(Path(__file__).with_name(name))
                           for name in ("check_sandboxes.py", "prepare.py", "stage.py", "manifest.py", "isolated.py")})
    rows = tasks(repo)
    selected = pilot(rows)
    records, pending = {}, {}
    start = time.monotonic()
    resumed = 0
    with dataset(repo) as (data, loader, backend), ThreadPoolExecutor(workers) as pool:
        for row in rows:
            key = row["file_id"]
            path = out / (key + ".json")
            identity = dict(task=row["sha256"], revision=REV, runner=version, image=BASE)
            if path.exists():
                done = json.loads(path.read_bytes())
                if (done["identity"] == identity and done["status"] in ("missing", "verified")
                        and done["checksum"] == fingerprint({k:v for k,v in done.items() if k != "checksum"})):
                    records[key] = done
                    resumed += 1
                    continue
            future = pool.submit(probe, load(row, data, loader), data / "assets", backend)
            pending[future] = (key, path, identity)
        for future in as_completed(pending):
            key, path, identity = pending[future]
            try:
                result = future.result()
            except Exception as exc:
                result = dict(status="error", kind=type(exc).__name__)
            result["identity"] = identity
            result["checksum"] = fingerprint(result)
            write_checkpoint(path, result)
            records[key] = result
    summary = dict(revision=REV, runner=version, image=BASE, workers=workers, resumed=resumed,
                   counts=Counter(r["status"] for r in records.values()),
                   pilot=Counter(records[k]["status"] for k in selected),
                   verified_files=sum(r.get("files", 0) for r in records.values()),
                   missing_files=sum(r.get("missing", 0) for r in records.values()),
                   seconds=round(time.monotonic() - start, 3))
    write_checkpoint(out / "summary.json", summary)
    print(json.dumps(summary, sort_keys=True))
    return 2 if summary["counts"]["error"] else int(bool(summary["counts"]["missing"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--workers", type=int, choices=[1, 2, 3, 4], default=2)
    args = parser.parse_args()
    os.umask(0o077)
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    if args.out.is_symlink() or args.out.stat().st_uid != os.getuid() or args.out.stat().st_mode & 0o077:
        raise SystemExit("Require a private output directory")
    with (args.out / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        raise SystemExit(check(args.repo, args.out, args.workers))
