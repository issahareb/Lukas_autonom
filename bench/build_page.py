# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Build the static download page from a reviewed checkout without contacting a server."""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
import prepare
from build_review import archive


def build(dest, revision):
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("use a full commit ID")
    name, kit = archive(revision)
    dest.mkdir(mode=0o700)
    (dest / name).write_bytes(kit)
    code = (BASE / "prepare.py").read_bytes()
    (dest / "prepare.py").write_bytes(code)
    template = BASE / "start"
    html = (template / "index.html").read_text(encoding="utf-8")
    page = html.replace(
        "@@REPO@@", "https://github.com/issahareb/Lukas_autonom/blob/" + revision
    )
    page = page.replace("@@SHORT@@", revision[:12]).replace(
        "@@HASH@@", hashlib.sha256(code).hexdigest()
    )
    page = page.replace("@@KIT@@", name).replace(
        "@@SIZE@@", str((len(kit) + 999) // 1000)
    )
    checker = "python3 -I -S -B bench/build_review.py"
    page = page.replace("@@CHECK_STARTER@@", f"{checker} --check-starter ../prepare.py")
    page = page.replace(
        "@@CHECK_ZIP@@", f"{checker} --revision {revision} --check-zip ../{name}"
    )
    page = page.replace("@@KITSHA@@", hashlib.sha256(kit).hexdigest())
    (dest / "index.html").write_bytes(page.encode())
    for name in ("start.css", "start.js"):
        (dest / name).write_bytes((template / name).read_bytes())
    entries = [
        {
            "id": item.name,
            "links": prepare.accepted_links(item),
            "commit": item.commit,
            "files": item.count,
            "summary": item.contents,
            "later": item.later,
        }
        for item in prepare.PROFILES.values()
    ]
    (dest / "catalog.js").write_bytes(
        ("const catalog = " + json.dumps(entries, indent=2) + ";\n").encode()
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--revision", required=True)
    args = parser.parse_args()
    build(args.destination, args.revision)
