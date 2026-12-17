# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Exercise the real reader on synthetic 60-task trees, without a network connection."""
import hashlib
import json
from pathlib import Path
import tempfile
import snapshot as w


def entry(name, value, large=False):
    row = {"rfilename": name, "size": len(value)}
    if large:
        row["lfs"] = {"sha256": hashlib.sha256(value).hexdigest(), "size": len(value)}
    else:
        row["blobId"] = hashlib.sha1(b"blob " + str(len(value)).encode() + b"\0" + value, usedforsecurity=False).hexdigest()
    return row


def sample(number):
    return f"01_Example_task_{number}_smoke"


def source(v):
    return {f"{sample(i)}/{leaf}": value for i in range(60) for leaf, value in [
        ("task.toml", bytes([v if i in (0, 1) else 3])),
        ("instruction.md", b"T"),
        ("tests/checks.py", b'raise RuntimeError("must not be executed")'),
        ("environment/Bild-ü.png", bytes(range(250)) * 20),
    ]}


def doc(v):
    rows = [entry(k, data, k.endswith(".png")) for k, data in source(v).items()]
    return {"id": w.DATASET, "sha": w.PINS[v], "siblings": list(reversed(rows))}


if __name__ == "__main__":
    real = json.loads((w.HERE / "pins.json").read_text())
    old, new = [real["snapshots"][v] for v in w.PINS]
    assert sum(old[k]!=new[k] for k in old) == 49
    assert [sum(x["files"] for x in r.values()) for r in (old,new)] == [3379,3386]
    assert [sum(len(x["lfs"]) for x in r.values()) for r in (old,new)] == [182,184]
    index = w.make_index([doc(0), doc(1)])
    with tempfile.TemporaryDirectory() as home:
        root=Path(home)
        for v in (0, 1):
            for name, data in source(v).items():
                p = root / name
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(data)
            assert w.audit(root,index)["matching_revisions"] == [w.PINS[v]]
        (root/sample(0)/"task.toml").write_bytes(b"\x00")
        mixed = w.audit(root,index)
        assert not mixed["matching_revisions"] and mixed["verified_tasks"] == 60
        (root/sample(0)/"task.toml").write_bytes(b"\x01")
        image = root/sample(0)/"environment/Bild-ü.png"
        correct = image.read_bytes()
        image.write_bytes(b"x"*len(correct))
        assert w.audit(root,index)["tasks"][sample(0)]["status"] == "content-mismatch"
        image.write_bytes(b"version https://git-lfs.github.com/spec/v1\n")
        assert w.audit(root,index)["tasks"][sample(0)]["status"] == "layout-mismatch"
        image.unlink()
        image.symlink_to(root/sample(1)/"environment/Bild-ü.png")
        assert w.audit(root,index)["tasks"][sample(0)]["status"] == "unreadable"
        image.unlink()
        image.write_bytes(correct)
        (root/sample(61)).mkdir()
        assert not w.audit(root,index)["matching_revisions"]
        (root/sample(61)).rmdir()
        (root/sample(0)).rename(root/"other")
        assert w.audit(root,index)["tasks"][sample(0)]["status"] == "missing"
        (root/sample(0)).symlink_to(root/"other",target_is_directory=True)
        assert w.audit(root,index)["tasks"][sample(0)]["status"] == "unreadable"
    for mode in ["dup","missing","wrong","escape"]:
        a = doc(0)
        if mode=="dup": a["siblings"].append(a["siblings"][0])
        if mode=="missing": a["siblings"].pop()
        if mode=="wrong": a["sha"]="untrusted"
        if mode=="escape": a["siblings"][0]["rfilename"]=sample(3)+"/../outside"
        try:
            w.make_index([a,doc(1)])
        except ValueError:
            continue
        raise AssertionError(mode)
    print("PASS pinned inventories, 2 synthetic suites, mixed revisions, file drift, LFS pointers, missing files, links and invalid metadata")
