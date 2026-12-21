# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Prepare a pinned public benchmark from a link. No installers, credentials or model calls."""

import argparse
import hashlib
import http.client
import io
import json
import re
import stat
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path


class Hold(ValueError):
    """Only raise with a fixed, public explanation. Never echo user input."""


@dataclass(frozen=True)
class Profile:
    name: str
    repo: str
    commit: str
    max_archive: int
    count: int
    size: int
    digest: str
    includes: tuple[str, ...]
    contents: str
    later: str

    @property
    def prefix(self):
        return f"{self.repo.split('/')[1]}-{self.commit}/"

    def selected(self, name):
        return name in ("README.md", "LICENSE") or any(
            name.startswith(key) if key.endswith("/") else name == key
            for key in self.includes
        )


HARBOR_REV = "c880033a1bd4023ffe0175bb2983b46719a7e36b"
PROFILES = {
    "swe": Profile(
        "swe",
        "TokenRhythm/claw-swe-bench",
        "931b74f86bc3e087167672ddb63f85295025c251",
        512_000,
        30,
        112030,
        "3f7c3f83e5cbb5d25a09da43f0f44a1636c2dfe7ba1e446dcbae351dd1cd6c38",
        (
            "claw_swebench/",
            "config/",
            "prompts/",
            "requirements.txt",
            "run_eval.py",
            "run_infer.py",
        ),
        "Claw-SWE-Bench runner and lists of 50 Verified and 300 Multilingual task IDs",
        "Dataset records, task images, Docker isolation, coding adapter and separate grader",
    ),
    "tau2": Profile(
        "tau2",
        "sierra-research/tau2-bench",
        "5ba9e3e56db57c5e4114bf7f901291f09b2c5619",
        64_000_000,
        120,
        26983883,
        "48ff339afe79f217de9ae9beb7821e20aeca4145d6bd2bfef48586bc77819e7a",
        (
            "src/tau2/",
            "data/tau2/domains/",
            "data/tau2/user_simulator/",
            "pyproject.toml",
            "pdm.lock",
        ),
        "tau2 v0.1.3 runner, policies, simulated stores and tasks, excluding prior results",
        "Isolated dependencies, agent, simulated customer and official evaluation settings",
    ),
    "wild": Profile(
        "wild",
        "InternLM/WildClawBench",
        "bd4700c05007b7c5bbd56e678bb9f099ac7e9b65",
        20_000_000,
        87,
        1069395,
        "1cc86cefbb01c3ffbda2ac1ce4c50b453a85bd1141e3b576f31ca0bc77dd278d",
        ("src/", "tasks/", "eval/", "requirements.txt", "CITATION.cff"),
        "WildClawBench task briefs and reference code",
        "Harbor snapshot (15,412,146,324 bytes), isolated task images, agent and judge",
    ),
}


def accepted_links(entry):
    root = "https://github.com/" + entry.repo
    links = [
        root + suffix
        for suffix in (
            "",
            ".git",
            "/tree/main",
            "/blob/main/README.md",
            "/tree/" + entry.commit,
            "/blob/" + entry.commit + "/README.md",
        )
    ]
    if entry.name == "swe":
        links.append("https://claw-swe-bench.github.io")
    if entry.name == "wild":
        hf = "https://huggingface.co/datasets/internlm/WildClawBench-Harbor"
        links.extend((hf, hf + "/tree/main", hf + "/tree/" + HARBOR_REV))
    return links


def resolve(link):
    # The pasted URL is a selector. No part of it is used as a request target.
    if not isinstance(link, str) or not re.fullmatch(
        r"https://[A-Za-z0-9._/#-]{1,250}", link
    ):
        raise Hold(
            "Use a plain public HTTPS link without credentials, parameters or whitespace."
        )
    clean = link.removesuffix("#readme").removesuffix("/")
    for entry in PROFILES.values():
        if any(clean.lower() == url.lower() for url in accepted_links(entry)):
            return entry
    raise Hold(
        "Unsupported link or revision. Use a listed repository URL, or inspect a public GitHub repository with --inspect."
    )


def tree_hash(files):
    rows = [
        [name, len(data), hashlib.sha256(data).hexdigest()]
        for name, data in sorted(files.items())
    ]
    return hashlib.sha256(
        json.dumps(rows, separators=(",", ":"), ensure_ascii=True).encode("ascii")
    ).hexdigest()


def receipt(item):
    return {
        "format": "lukas.prepared-source.v1",
        "profile": item.name,
        "repository": item.repo,
        "commit": item.commit,
        "files": item.count,
        "bytes": item.size,
        "selected_tree_sha256": item.digest,
        "ready_to_score": False,
        "model_calls": 0,
    }


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise Hold("Unexpected redirect. Stop and review the public source.")


def download(host, path, limit):
    """Fixed HTTPS hosts, public GET only. No cookies, netrc, redirects or proxy credentials."""
    deadline = time.monotonic() + 180
    if host not in ("codeload.github.com", "api.github.com") or not path.startswith(
        "/"
    ):
        raise Hold("Unapproved public source.")
    # Some evaluation hosts require a CONNECT proxy. Never copy proxy
    # credentials into a request. TLS still terminates at the approved host.
    proxy = urllib.request.getproxies().get("https")
    if proxy and (
        "@" in proxy or urllib.parse.urlsplit(proxy).scheme not in {"http", "https"}
    ):
        raise Hold(
            "Use a local archive when a proxy requires credentials or an unsupported protocol."
        )
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({"https": proxy} if proxy else {}), NoRedirect()
    )
    req = urllib.request.Request(
        "https://" + host + path,
        headers={
            "User-Agent": "LUKAS-public-source-review/1",
            "Accept-Encoding": "identity",
            "Connection": "close",
        },
    )
    try:
        with opener.open(req, timeout=30) as response:
            if (
                response.status != 200
                or response.getheader("Content-Encoding", "identity") != "identity"
            ):
                raise Hold(
                    "The public source did not return plain HTTP 200. No redirects followed. Try a reviewed local archive."
                )
            length = response.getheader("Content-Length")
            if length is not None and (
                not re.fullmatch(r"[0-9]{1,12}", length) or int(length) > limit
            ):
                raise Hold("Unexpected source size. Check the pinned version.")
            data = bytearray()
            while True:
                chunk = response.read1(min(131072, limit + 1 - len(data)))
                if time.monotonic() > deadline:
                    raise Hold("Source request exceeded the time limit.")
                if not chunk:
                    break
                data.extend(chunk)
                if len(data) > limit:
                    raise Hold("Source exceeded its byte limit.")
            if length is not None and len(data) != int(length):
                raise Hold("Incomplete source download.")
            return bytes(data)
    except urllib.error.HTTPError as error:
        error.close()
        raise Hold(
            "GitHub did not accept the public request. Check the URL or try a reviewed local archive."
        ) from None


def require_plain(path, *, folder=False):
    info = path.lstat()
    kind = stat.S_ISDIR if folder else stat.S_ISREG
    if (
        not kind(info.st_mode)
        or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    ):
        raise Hold(
            "Expected a regular directory or file. Links and special files are not allowed."
        )
    return info


def read_limited(path, limit):
    if require_plain(path).st_size > limit:
        raise Hold("Local file exceeds the expected size.")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise Hold("Local file grew during review.")
    return data


def safe_parts(name):
    parts = name.split("/")
    if len(parts) > 16 or len(name) > 200:
        raise Hold("Unexpected archive path depth or length.")
    for part in parts:
        if (
            not re.fullmatch(r"[A-Za-z0-9_.+ -]{1,140}", part)
            or part.endswith((".", " "))
            or re.fullmatch(
                r"(?i:con|prn|aux|nul|com[0-9]|lpt[0-9])", part.split(".")[0].strip()
            )
            or part.lower() == ".git"
        ):
            raise Hold("Unsafe archive path.")
    return parts


def validate(item, files):
    if (
        len(files) != item.count
        or sum(map(len, files.values())) != item.size
        or tree_hash(files) != item.digest
    ):
        raise Hold(
            "Prepared contents differ from the pinned SHA-256 manifest. Nothing may run."
        )


def unpack(item, raw):
    # GitHub archives have a 40-byte commit comment. Limit central-directory
    # size before zipfile builds its in-memory metadata. ZIP64 is unnecessary.
    if (
        not 62 <= len(raw) <= item.max_archive
        or raw[:4] != b"PK\x03\x04"
        or raw[-62:-58] != b"PK\x05\x06"
        or raw[-42:-40] != b"\x28\x00"
        or raw[-40:] != item.commit.encode("ascii")
    ):
        raise Hold("Expected a GitHub ZIP for the exact commit.")
    count, size, offset = struct.unpack_from("<HII", raw, len(raw) - 52)
    if not 1 <= count <= 1024 or size > 200_000 or offset + size != len(raw) - 62:
        raise Hold("Unexpected archive directory.")
    files, seen, parents = {}, set(), set()
    total = 0
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        if len(z.filelist) != count or z.comment != item.commit.encode("ascii"):
            raise Hold("Unexpected archive revision or entry count.")
        for info in z.filelist:
            path = info.orig_filename
            mode = stat.S_IFMT(info.external_attr >> 16)
            if (
                path != info.filename
                or not path.startswith(item.prefix)
                or mode not in (0, stat.S_IFDIR if info.is_dir() else stat.S_IFREG)
                or info.flag_bits & 1
                or info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
            ):
                raise Hold("Unexpected archive member type, link or root.")
            name = path[len(item.prefix) :].removesuffix("/")
            if path == item.prefix:
                continue
            parts = safe_parts(name.lower())
            key = name.lower()
            if key in seen or (key in parents and not info.is_dir()):
                raise Hold("Duplicate or conflicting archive path.")
            for j in range(1, len(parts)):
                parent = "/".join(parts[:j])
                if parent in seen and parent not in parents:
                    raise Hold("Archive file used as a directory.")
                parents.add(parent)
            seen.add(key)
            if info.is_dir():
                parents.add(key)
                continue
            if not item.selected(name):
                continue
            total += info.file_size
            if total > item.size or len(files) >= item.count:
                raise Hold("Selected entries exceed their limits.")
            with z.open(info) as stream:
                data = stream.read(info.file_size + 1)
            if len(data) != info.file_size:
                raise Hold("Incomplete archive entry.")
            files[name] = data
    validate(item, files)
    return files


def verify(root):
    require_plain(root, folder=True)
    if {entry.name for entry in root.iterdir()} != {"receipt.json", "source"}:
        raise Hold("Not a clean prepared directory. Use a new destination.")
    record = read_limited(root / "receipt.json", 2048)
    item = next((p for p in PROFILES.values() if encode(p) == record), None)
    if not item:
        raise Hold("Missing or altered preparation receipt.")
    files = {}
    remaining = item.size

    def scan(current, prefix):
        nonlocal remaining
        require_plain(current, folder=True)
        for part in current.iterdir():
            path = prefix + part.name
            safe_parts(path)
            if stat.S_ISDIR(part.lstat().st_mode):
                scan(part, path + "/")
            else:
                if len(files) >= item.count or not item.selected(path):
                    raise Hold("Unexpected file in prepared directory.")
                data = read_limited(part, remaining)
                files[path] = data
                remaining -= len(data)

    scan(root / "source", "")
    validate(item, files)
    return item


def encode(item):
    return (json.dumps(receipt(item), indent=2, sort_keys=True) + "\n").encode("ascii")


def prepare(item, target, archive=None):
    if target.exists() or target.is_symlink():
        if archive is not None or verify(target) != item:
            raise Hold(
                "Destination exists. Use a fresh directory, or verify the existing one."
            )
        return "Rechecked"
    require_plain(target.parent, folder=True)
    if archive is None:
        raw = download(
            "codeload.github.com", f"/{item.repo}/zip/{item.commit}", item.max_archive
        )
    else:
        raw = read_limited(archive, item.max_archive)
    files = unpack(item, raw)
    # No extractall, no scripts, no file modes copied, no changes to existing
    # directories. If storage fails, an incomplete directory has no valid receipt.
    target.mkdir(mode=0o700)
    for name, data in files.items():
        dest = target / "source" / name
        dest.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        with dest.open("xb") as out:
            out.write(data)
    with (target / "receipt.json").open("xb") as out:
        out.write(encode(item))
    if verify(target) != item:
        raise Hold("Source check after writing failed.")
    return "Prepared"


def inspect(link):
    # Explicit, public GitHub metadata only. Never fetch a submitted URL,
    # archive, README text, script, package, dependency or model from this path.
    match = re.fullmatch(
        r"https://github\.com/([A-Za-z0-9][A-Za-z0-9-]{0,38})/([A-Za-z0-9][A-Za-z0-9._-]{0,99})/?",
        link,
    )
    if not match or ".." in link:
        raise Hold("Inspection accepts a plain public GitHub repository homepage only.")
    owner, repo = match.groups()
    raw = download(
        "api.github.com", f"/repos/{owner}/{repo}/git/trees/HEAD?recursive=1", 2_000_000
    )
    try:
        index = json.loads(raw)
        if index["truncated"] is not False or len(index["tree"]) > 10000:
            raise Hold("Incomplete GitHub listing. Manual review required.")
        paths = {
            row["path"]
            for row in index["tree"]
            if row["type"] == "blob" and row["mode"] in ("100644", "100755")
        }
        if not all(isinstance(p, str) and len(p) <= 512 for p in paths):
            raise Hold("Unexpected GitHub paths.")
    except (ValueError, KeyError, TypeError, RecursionError):
        raise Hold("Incomplete public metadata. Manual review required.") from None
    harbor = sum(
        all(
            p.removesuffix("task.toml") + need in paths
            for need in ("instruction.md", "environment/Dockerfile", "tests/test.sh")
        )
        for p in paths
        if p.split("/")[-1] == "task.toml"
    )
    print(f"Harbor-style task directories: {harbor}.")
    if {"run_infer.py", "run_eval.py", "claw_swebench/claws/base.py"} <= paths:
        print("Possible Claw-SWE layout.")
    if {"src/tau2/agent/base.py", "src/tau2/registry.py"} <= paths:
        print("Possible tau2 layout.")
    print(
        "Layout hints only. Review upstream code, scoring and isolation before adding a profile. No files prepared."
    )


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Hold("Invalid arguments. Use --help. Never put secrets in a command.")


def main(argv=None):
    parser = Parser(description=__doc__, allow_abbrev=False)
    parser.add_argument(
        "link", nargs="?", help="public project link, or paste it at the prompt"
    )
    parser.add_argument(
        "--out", type=Path, help="new private directory in an existing trusted parent"
    )
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument(
        "--plan",
        action="store_true",
        help="show the reviewed version without network access",
    )
    modes.add_argument(
        "--archive", type=Path, help="use a local GitHub ZIP instead of a download"
    )
    modes.add_argument(
        "--verify", type=Path, metavar="DIR", help="recheck prepared source offline"
    )
    modes.add_argument(
        "--inspect",
        action="store_true",
        help="request a public GitHub file list only, without preparing or running anything",
    )
    try:
        options = parser.parse_args(argv)
        if sys.version_info < (3, 11):  # noqa: UP036 - standalone download, no package manager
            raise Hold("Use Python 3.11 or later.")
        if options.verify:
            if options.link or options.out:
                raise Hold("Use --verify DIR on its own.")
            item = verify(options.verify)
            print("Verified source only", item.repo, item.commit, item.digest)
            return 0
        link = (
            options.link
            if options.link is not None
            else input("Public benchmark link (never a key): ")
        )
        if options.inspect:
            if options.out:
                raise Hold("No directory is needed for --inspect.")
            inspect(link)
            return 0
        item = resolve(link)
        print(f"Source  https://github.com/{item.repo}/tree/{item.commit}")
        print(f"Profile {item.name} | {item.contents}")
        print(
            f"Limit   {item.max_archive:,} archive bytes | {item.count} files kept | {item.size:,} bytes"
        )
        print(f"Later   {item.later}")
        print(f"SHA256  {item.digest}", flush=True)
        if not options.plan:
            dest = options.out or Path(
                "lukas-bench-" + item.name + "-" + item.commit[:12]
            )
            result = prepare(item, dest, options.archive)
            print(
                f"{result} source in {str(dest)!a}. Keep it unchanged and use a separate working copy."
            )
        print("No model, dependency installation or scoring. Not a benchmark result.")
        return 0
    except Hold as err:
        print("HOLD", err, file=sys.stderr)
    except (
        OSError,
        EOFError,
        ValueError,
        UnicodeError,
        RuntimeError,
        OverflowError,
        http.client.HTTPException,
        zipfile.BadZipFile,
        zipfile.LargeZipFile,
        struct.error,
        zlib.error,
    ):
        print(
            "HOLD Source unavailable, malformed or incomplete. Check your connection, storage and directory.",
            file=sys.stderr,
        )
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
