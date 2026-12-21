# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Package the review worker and its runtime sources from a clean, trusted revision."""

import argparse
import hashlib
import io
import json
import re
import stat
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    "LICENSE",
    "NOTICE",
    "THIRD_PARTY_NOTICES.txt",
    "bench/REVIEW.md",
    "bench/agent.mjs",
    "bench/agent.test.mjs",
    "bench/check_gateway.py",
    "bench/check_harbor.py",
    "bench/check_tau2.py",
    "bench/lukas_review/__init__.py",
    "bench/lukas_review/client.py",
    "bench/lukas_review/harbor.py",
    "bench/lukas_review/tau2.py",
    "bench/lukas_review/workspace.py",
    "bench/prepare.py",
    "bench/review.py",
    "bench/reviewer.Caddyfile",
    "bench/test_prepare.py",
    "bench/test_review.py",
    "bench/test_workspace.py",
    "lib/lukas-core/package.json",
    "lib/lukas-core/src/agent/action-ledger.ts",
    "lib/lukas-core/src/agent/agent-loop.ts",
    "lib/lukas-core/src/agent/argument-schema.ts",
    "lib/lukas-core/src/agent/attempt-key.ts",
    "lib/lukas-core/src/agent/rounds.ts",
    "lib/lukas-core/src/agent/strict-json.ts",
    "lib/lukas-core/src/author.ts",
    "lib/lukas-core/src/locales/de.ts",
    "lib/lukas-core/src/locales/en.ts",
    "lib/lukas-core/src/model/compact.ts",
    "lib/lukas-core/src/model/context-facts.ts",
    "lib/lukas-core/src/model/continuation.ts",
    "lib/lukas-core/src/model/image-marker.ts",
    "lib/lukas-core/src/model/media.ts",
    "lib/lukas-core/src/model/result-store.ts",
)

START = """# L.U.K.A.S. independent review kit

Issa Hareb (https://issahareb.me) · AGPL-3.0-only · [Source at this revision](https://github.com/issahareb/Lukas_autonom/tree/{commit})

Read [the review guide](bench/REVIEW.md) first. Use a private, disposable
directory. This source kit does not contain a model or a benchmark dataset.
Nothing needs to be uploaded or registered. Never paste an API key here.

1. Review the sources. MANIFEST.json lists content hashes and the source revision.
2. With Python 3.11+ and Node.js 22.18+ or 24, run the local protocol check
   from this directory. It uses a simulated loopback server and no provider.
3. Preview a source download without fetching anything. Replace the example
   URL with the public repository URL you want to check. Remove --plan only
   to download and verify the selected public files.

~~~sh
python3 -I -S -B bench/test_review.py
python3 -I -S -B bench/prepare.py --plan https://github.com/sierra-research/tau2-bench
~~~

On Windows, use py -3 instead of python3. No pip or npm installation is
required for these commands. Host-specific adapters have separate prerequisites.
The [full coding adapter](https://github.com/issahareb/Lukas_autonom/tree/{commit}/artifacts/api-server/bench/swe/claw)
needs the complete repository. A successful check is not a benchmark score.
"""


def archive(commit, root=ROOT):
    if not re.fullmatch(r"[a-f0-9]{40}", commit) or commit == "0" * 40:
        raise ValueError("use a full commit ID")
    prefix = "lukas-review-" + commit[:12]
    contents = {"START.md": START.format(commit=commit).encode()}
    root = root.resolve(strict=True)
    for name in FILES:
        path = root / name
        info = path.lstat()
        if (
            path.resolve(strict=True) != path
            or not stat.S_ISREG(info.st_mode)
            or info.st_size > 250_000
        ):
            raise ValueError("invalid or linked release source")
        contents[name] = path.read_bytes()
    receipt = {
        "schema": "lukas.source.v1",
        "commit": commit,
        "ready_to_score": False,
        "sha256": {k: hashlib.sha256(v).hexdigest() for k, v in contents.items()},
    }
    contents["MANIFEST.json"] = (
        json.dumps(receipt, sort_keys=True, indent=2) + "\n"
    ).encode()
    output = io.BytesIO()
    # Store source bytes verbatim. No host paths, times, owners or zlib version.
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_STORED) as z:
        for name, value in sorted(contents.items()):
            item = zipfile.ZipInfo(prefix + "/" + name, date_time=(1980, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = (stat.S_IFREG | 0o644) << 16
            z.writestr(item, value)
    return prefix + ".zip", output.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--revision", required=True)
    options = parser.parse_args()
    file, data = archive(options.revision)
    with Path(file).open("xb") as target:
        target.write(data)
    print(hashlib.sha256(data).hexdigest(), file)
