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
        "Unsupported link or revision. Use a listed repository URL, or inspect a public GitHub project or Hugging Face dataset with --inspect."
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


def download(host, path, limit, *, accept="*/*"):
    """Fixed HTTPS hosts, public GET only. No cookies, netrc, redirects or proxy credentials."""
    deadline = time.monotonic() + 180
    if host not in (
        "codeload.github.com",
        "api.github.com",
        "huggingface.co",
    ) or not path.startswith("/"):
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
            "Accept": accept,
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
            "The host did not accept the public request. Check the link, version and public access."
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


# Unknown projects are never treated as reviewed execution profiles. This path
# accepts one small public text file only. It never imports upstream code or
# forwards dataset policies, answer keys, commands or tool declarations.
MAX_DATA = 8 * 1024 * 1024
MAX_QUESTIONS = 10_000
MAX_OUTPUT = 12 * 1024 * 1024
MAX_PROMPT = 64 * 1024
DATASET_ROOT = "https://huggingface.co/datasets/"
PROJECT = r"([A-Za-z0-9][A-Za-z0-9-]{0,38})/([A-Za-z0-9][A-Za-z0-9._-]{0,99})"
JSON_PATH = (
    r"((?:[A-Za-z0-9][A-Za-z0-9._-]*/){0,12}[A-Za-z0-9][A-Za-z0-9._-]*\.(jsonl?))"
)
DATASET_PROJECT = re.compile(re.escape(DATASET_ROOT) + PROJECT + "/?")
FILE_LINK = re.compile(
    r"https://github\.com/" + PROJECT + r"/blob/(main|master|[a-f0-9]{40})/" + JSON_PATH
)
DATASET_LINK = re.compile(
    re.escape(DATASET_ROOT) + PROJECT + r"/blob/(main|[a-f0-9]{40})/" + JSON_PATH
)


def file_selector(link):
    match = (
        (FILE_LINK.fullmatch(link) or DATASET_LINK.fullmatch(link))
        if isinstance(link, str) and len(link) <= 250
        else None
    )
    if not match or ".." in link or match[2].lower().endswith(".git"):
        raise Hold(
            "Use a public GitHub or Hugging Face dataset JSON or JSONL file link on main or a full commit. GitHub also supports master."
        )
    return match.groups()


def strict_data(text):
    def unique(items):
        result = dict(items)
        if len(result) != len(items):
            raise Hold("Duplicate JSON field. No ambiguous records accepted.")
        return result

    def reject(_):
        raise Hold("Non-finite JSON number.")

    try:
        return json.loads(text, object_pairs_hook=unique, parse_constant=reject)
    except Hold:
        raise
    except (ValueError, RecursionError, OverflowError):
        raise Hold("Malformed JSON. Check the data format.") from None


def question_rows(raw, kind, *, limit=MAX_DATA):
    if len(raw) > limit or kind not in ("json", "jsonl"):
        raise Hold("Expected a JSON or JSONL file up to 8 MiB.")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeError:
        raise Hold("The question file must use UTF-8.") from None
    if kind == "jsonl":
        # U+2028 is valid inside JSON strings. Only LF separates records.
        if text.count("\n") > MAX_QUESTIONS:
            raise Hold("Too many lines.")
        rows = [strict_data(line) for line in text.removesuffix("\n").split("\n")]
    else:
        rows = strict_data(text)
        if type(rows) is dict:
            arrays = [rows[k] for k in ("tasks", "questions") if k in rows]
            rows = arrays[0] if len(arrays) == 1 else None
    if type(rows) is not list or not 1 <= len(rows) <= MAX_QUESTIONS:
        raise Hold("Expected 1 to 10,000 question records.")
    seen = set()
    result = []
    for pos, row in enumerate(rows, 1):
        if type(row) is not dict:
            raise Hold("Each question must be one JSON object.")
        prompts = [row[k] for k in ("prompt", "instruction", "question") if k in row]
        ids = [row[k] for k in ("id", "task_id", "instance_id") if k in row]
        if len(prompts) != 1 or len(ids) > 1:
            raise Hold(
                "Expected exactly one text field and at most one identifier per record."
            )
        label = ids[0] if ids else "row-" + str(pos)
        if type(label) is int and 0 <= label < 2**53:
            label = str(label)
        if (
            type(label) is not str
            or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.:_/-]{0,95}", label)
            or ".." in label
            or label in seen
        ):
            raise Hold("Each identifier must be short, distinct and unambiguous.")
        seen.add(label)
        prompt = prompts[0]
        if (
            type(prompt) is not str
            or not prompt.strip()
            or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]", prompt)
            or len(prompt.encode("utf-8")) > MAX_PROMPT
        ):
            raise Hold("Invalid or oversized question text.")
        result.append({"id": label, "prompt": prompt})
    return result


def encode_questions(rows):
    # ASCII escaping keeps line breaks, controls and Unicode directional marks
    # inside JSON strings rather than displaying them as terminal commands.
    data = b"".join(
        (json.dumps(row, ensure_ascii=True, sort_keys=True) + "\n").encode("ascii")
        for row in rows
    )
    if len(data) > MAX_OUTPUT:
        raise Hold("The extracted text exceeds 12 MiB.")
    return data


def public_revision(owner, repo, ref):
    base = f"/repos/{owner}/{repo}"
    host = "api.github.com"
    info = strict_data(download(host, base, 128 * 1024).decode("utf-8"))
    if (
        type(info) is not dict
        or info.get("private") is not False
        or info.get("visibility") != "public"
        or type(info.get("full_name")) is not str
        or info["full_name"].lower() != f"{owner}/{repo}".lower()
    ):
        raise Hold("The selected repository is not confirmed public at this location.")
    if ref in ("main", "master", "HEAD"):
        ref = (
            download(
                host, base + "/commits/" + ref, 128, accept="application/vnd.github.sha"
            )
            .decode("ascii")
            .strip()
        )
        if not re.fullmatch("[a-f0-9]{40}", ref):
            raise Hold("Could not pin a public commit.")
    return ref


def dataset_listing(owner, repo, ref):
    """Check visibility and pin a small public dataset before reading any file."""
    raw = download(
        "huggingface.co",
        f"/api/datasets/{owner}/{repo}/revision/{ref}?blobs=true",
        2_000_000,
    )
    info = strict_data(raw.decode("utf-8"))
    if (
        type(info) is not dict
        or info.get("id") != f"{owner}/{repo}"
        or any(info.get(k) is not False for k in ("private", "gated", "disabled"))
        or type(info.get("sha")) is not str
        or not re.fullmatch("[a-f0-9]{40}", info["sha"])
        or ref not in ("main", info["sha"])
        or type(info.get("siblings")) is not list
        or len(info["siblings"]) > 10_000
    ):
        raise Hold("Cannot confirm this public dataset, file list and revision.")
    seen = set()
    plain = {}
    for row in info["siblings"]:
        path = row.get("rfilename") if type(row) is dict else None
        if not isinstance(path, str) or not path or len(path) > 512 or path in seen:
            raise Hold("Missing or ambiguous dataset metadata.")
        seen.add(path)
        # Never follow LFS or Xet storage URLs, even for small files.
        if (
            "lfs" not in row
            and "xetHash" not in row
            and type(row.get("size")) is int
            and 1 <= row["size"] <= MAX_DATA
        ):
            plain[path] = row["size"]
    return info["sha"], plain


def dataset_project(link):
    match = DATASET_PROJECT.fullmatch(link)
    if not match or ".." in link or match[2].lower().endswith(".git"):
        raise Hold("Use a plain public Hugging Face dataset link.")
    return match.groups()


def github_project(link):
    match = re.fullmatch(r"https://github\.com/" + PROJECT + "/?", link)
    if not match or ".." in link or match[2].lower().endswith(".git"):
        raise Hold("Choose a plain public GitHub project link.")
    return match.groups()


def project_files(link):
    if link.startswith(DATASET_ROOT):
        owner, repo = dataset_project(link)
        ref, plain = dataset_listing(owner, repo, "main")
        return DATASET_ROOT + owner + "/" + repo, ref, plain
    owner, repo = github_project(link)
    ref = public_revision(owner, repo, "HEAD")
    raw = download(
        "api.github.com",
        f"/repos/{owner}/{repo}/git/trees/{ref}?recursive=1",
        2_000_000,
    )
    index = strict_data(raw.decode("utf-8"))
    if (
        type(index) is not dict
        or index.get("truncated") is not False
        or type(index.get("tree")) is not list
        or len(index["tree"]) > 10_000
    ):
        raise Hold("Incomplete GitHub listing. Use a direct file link.")
    seen = set()
    plain = {}
    for row in index["tree"]:
        path = row.get("path") if type(row) is dict else None
        if not isinstance(path, str) or len(path) > 512 or path in seen:
            raise Hold("Unexpected GitHub metadata. No file selected.")
        seen.add(path)
        # Ignore symlinks, submodules, code, likely answer keys and metadata.
        # Only display paths accepted by the same strict parser as direct links.
        if (
            row.get("type") != "blob"
            or row.get("mode") != "100644"
            or type(row.get("size")) is not int
            or not 1 <= row["size"] <= MAX_DATA
        ):
            continue
        plain[path] = row["size"]
    return f"https://github.com/{owner}/{repo}", ref, plain


def pick_questions(link):
    """List a few likely text sets, never choose a split or follow a tree URL."""
    project, ref, plain = project_files(link)
    prefix = f"{project}/blob/{ref}/"
    candidates = []
    for path, size in plain.items():
        try:
            file_selector(prefix + path)
        except Hold:
            continue
        terms = set(re.split(r"[./_-]+", path.lower()))
        if terms & {
            "answers",
            "answer",
            "solutions",
            "solution",
            "gold",
            "results",
            "secrets",
            "keys",
            "train",
            "training",
            "private",
            "predictions",
            "labels",
            "config",
            "package",
            "metadata",
        }:
            continue
        if not terms & {
            "question",
            "questions",
            "input",
            "inputs",
            "prompt",
            "prompts",
            "tasks",
            "test",
            "eval",
            "evaluation",
            "validation",
            "dev",
            "problems",
            "instructions",
        }:
            continue
        candidates.append((path, size))
        if len(candidates) > 64:
            raise Hold("Too many possible sets. Use a direct file link.")
    if not candidates:
        raise Hold(
            "No likely question file found. Try a direct public JSON or JSONL link."
        )
    candidates.sort()
    print(f"Public project {project} at {ref}")
    print(
        "Possible question files by name only. Check the split and license before choosing."
    )
    for number, (path, size) in enumerate(candidates, 1):
        print(f"{number}. {path}  ({size:,} bytes)")
    choice = input("Type one file number to download text, or press Enter to cancel: ")
    if not re.fullmatch(r"[1-9][0-9]?", choice) or int(choice) > len(candidates):
        raise Hold("No file selected. Nothing downloaded beyond metadata.")
    return prefix + candidates[int(choice) - 1][0]


def fetch_questions(link):
    owner, repo, ref, name, kind = file_selector(link)
    dataset = link.startswith(DATASET_ROOT)
    if dataset:
        ref, files = dataset_listing(owner, repo, ref)
        if name not in files:
            raise Hold(
                "Choose a small plain public file stored directly in the dataset."
            )
        project = DATASET_ROOT + owner + "/" + repo
    else:
        ref = public_revision(owner, repo, ref)
        project = f"https://github.com/{owner}/{repo}"
    source = f"{project}/blob/{ref}/{name}"
    # A branch may resolve to a longer path. A receipt must be replayable.
    file_selector(source)
    if dataset:
        raw = download(
            "huggingface.co",
            f"/datasets/{owner}/{repo}/raw/{ref}/{name}",
            files[name],
        )
        if len(raw) != files[name]:
            raise Hold("Dataset length changed. Check the original revision.")
    else:
        raw = download(
            "api.github.com",
            f"/repos/{owner}/{repo}/contents/{name}?ref={ref}",
            MAX_DATA,
            accept="application/vnd.github.raw+json",
        )
    rows = question_rows(raw, kind)
    data = encode_questions(rows)
    receipt = {
        "format": "lukas.untrusted-questions.v1",
        "source": source,
        "commit": ref,
        "source_sha256": hashlib.sha256(raw).hexdigest(),
        "questions_sha256": hashlib.sha256(data).hexdigest(),
        "rows": len(rows),
        "ready_to_score": False,
        "model_calls": 0,
    }
    return data, receipt


def verify_questions(root, digest):
    if not isinstance(digest, str) or not re.fullmatch("[0-9a-f]{64}", digest):
        raise Hold(
            "Provide the original receipt SHA-256 from outside the downloaded directory."
        )
    require_plain(root, folder=True)
    if {entry.name for entry in root.iterdir()} != {"receipt.json", "questions.jsonl"}:
        raise Hold("Expected only the receipt and questions.")
    record = read_limited(root / "receipt.json", 2048)
    if hashlib.sha256(record).hexdigest() != digest:
        raise Hold("The receipt has changed.")
    manifest = strict_data(record.decode("ascii"))
    if (
        type(manifest) is not dict
        or manifest.get("format") != "lukas.untrusted-questions.v1"
        or manifest.get("ready_to_score") is not False
        or manifest.get("model_calls") != 0
    ):
        raise Hold("Not a question preview.")
    _, _, commit, _, _ = file_selector(manifest.get("source"))
    if len(commit) != 40 or commit != manifest.get("commit"):
        raise Hold("Missing or inconsistent revision.")
    data = read_limited(root / "questions.jsonl", MAX_OUTPUT)
    if hashlib.sha256(data).hexdigest() != manifest.get("questions_sha256"):
        raise Hold("The questions have changed.")
    rows = question_rows(data, "jsonl", limit=MAX_OUTPUT)
    if len(rows) != manifest.get("rows") or encode_questions(rows) != data:
        raise Hold("The question set is not canonical.")
    return rows


def prepare_questions(link, target, *, pick=False):
    if target is not None:
        require_plain(target.parent, folder=True)
        if target.exists() or target.is_symlink():
            raise Hold("Choose a fresh output directory.")
    if pick:
        link = pick_questions(link)
    data, receipt = fetch_questions(link)
    encoded = (json.dumps(receipt, sort_keys=True, indent=2) + "\n").encode("ascii")
    digest = hashlib.sha256(encoded).hexdigest()
    target = target or Path("lukas-questions-" + digest[:12])
    require_plain(target.parent, folder=True)
    target.mkdir(mode=0o700)
    for name, blob in (("questions.jsonl", data), ("receipt.json", encoded)):
        with (target / name).open("xb") as file:
            file.write(blob)
    rows = verify_questions(target, digest)
    print(f"Prepared {len(rows)} untrusted questions in {str(target)!a}.")
    print("Pinned commit", receipt["commit"])
    print("Source SHA-256", receipt["source_sha256"])
    print("Keep this receipt SHA-256 separately", digest)
    print("Text only. Inspect it offline. No model, tools, installation or scoring.")


def check_questions(root, digest, row):
    rows = verify_questions(root, digest)
    if row is None:
        print("Verified untrusted questions", len(rows))
        return
    if not re.fullmatch(r"[1-9][0-9]{0,4}", row) or int(row) > len(rows):
        raise Hold("Choose a valid one-based row.")
    # Only the selected question becomes user input. Neither the system
    # policy nor the tool list ever comes from the downloaded file.
    policy = "Answer the single question as text. No external actions or tools are available."
    print(json.dumps({"policy": policy, "tools": []}, ensure_ascii=True))
    print(
        json.dumps(
            {"role": "user", "content": rows[int(row) - 1]["prompt"]}, ensure_ascii=True
        )
    )


def inspect(link):
    if link.startswith(DATASET_ROOT):
        owner, repo = dataset_project(link)
        ref, plain = dataset_listing(owner, repo, "main")
        count = sum(path.endswith((".json", ".jsonl")) for path in plain)
        print(f"Public dataset revision {ref}.")
        print(f"Small non-LFS files with JSON or JSONL extensions: {count}.")
        print(
            "Metadata only. No file downloaded. Review the split, schema and license."
        )
        return
    # Explicit, public GitHub metadata only. Never fetch a submitted URL,
    # archive, README text, script, package, dependency or model from this path.
    owner, repo = github_project(link)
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


def choose_action(link):
    """Classify a paste offline. Never send it to a URL resolver."""
    try:
        item = resolve(link)
    except Hold:
        item = None
    if item is not None:
        print(f"Reviewed source: {item.repo} at {item.commit}")
        print(item.contents)
        print(
            f"1. Fetch and verify source from GitHub (up to {item.max_archive:,} bytes)"
        )
        actions = ["source"]
    elif len(link) <= 250 and (
        FILE_LINK.fullmatch(link) or DATASET_LINK.fullmatch(link)
    ):
        file_selector(link)
        print("1. Pin and import public text questions only (up to 8 MiB)")
        actions = ["questions"]
    else:
        if link.startswith(DATASET_ROOT):
            dataset_project(link)
        else:
            github_project(link)
        print("1. Inspect the public project layout (metadata only)")
        print("2. List possible question files, then choose one by number")
        actions = ["inspect", "pick"]
    if item is None:
        host = "Hugging Face" if link.startswith(DATASET_ROOT) else "GitHub"
        print(f"The next step contacts {host} anonymously.")
    print("No model calls, code execution or grading.")
    choice = input("Choose an option, or press Enter to cancel: ")
    if choice not in ("1", "2") or int(choice) > len(actions):
        raise Hold("Cancelled before any request.")
    return actions[int(choice) - 1]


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
        help="request a public GitHub or Hugging Face dataset file list only, without preparing or running anything",
    )
    modes.add_argument(
        "--pick-questions",
        action="store_true",
        help="choose a possible text question file from a public GitHub project or Hugging Face dataset",
    )
    modes.add_argument(
        "--questions",
        action="store_true",
        help="extract text questions only from a public GitHub or Hugging Face dataset JSON or JSONL file",
    )
    modes.add_argument(
        "--check-questions",
        type=Path,
        metavar="DIR",
        help="verify a question preview offline using --receipt",
    )
    parser.add_argument(
        "--receipt",
        metavar="SHA256",
        help="independently saved receipt hash for --check-questions",
    )
    parser.add_argument(
        "--row",
        metavar="N",
        help="with --check-questions emit one record as tool-free input for review.py",
    )
    try:
        options = parser.parse_args(argv)
        if sys.version_info < (3, 11):  # noqa: UP036 - standalone download, no package manager
            raise Hold("Use Python 3.11 or later.")
        if options.check_questions:
            if options.link is not None or options.out is not None:
                raise Hold("Do not mix question verification and preparation.")
            check_questions(options.check_questions, options.receipt, options.row)
            return 0
        if options.row is not None or options.receipt is not None:
            raise Hold("Only use --row and --receipt with --check-questions.")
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
        if options.link is None and not (
            options.questions
            or options.pick_questions
            or options.inspect
            or options.archive
            or options.plan
        ):
            action = choose_action(link)
            options.inspect = action == "inspect"
            options.questions = action == "questions"
            options.pick_questions = action == "pick"
        if options.questions or options.pick_questions:
            prepare_questions(link, options.out, pick=options.pick_questions)
            return 0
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
