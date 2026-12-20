# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Create, inspect or audit a private paired evaluation. Never execute an agent."""
import argparse
from hashlib import sha256
from pathlib import Path
import sys

if sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from protocol import build, decode, digest, encode, fields, freeze, hash_id, minimum_clusters, read_lock, require
from receipts import audit
from reporting import summarize


def records(path, checksum):
    file = Path(path)
    require(file.is_file() and not file.is_symlink(), "invalid ledger")
    raw = file.read_bytes()
    require(sha256(raw).hexdigest() == hash_id(checksum), "ledger changed")
    require(not raw or raw.endswith(b"\n"), "truncated ledger")
    return [decode(line) for line in raw.splitlines()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("freeze")
    create.add_argument("inputs", type=Path)
    create.add_argument("output", type=Path)
    create.add_argument("--parent", nargs=2, metavar=("PATH", "SHA256"))
    for name in ("inspect", "audit"):
        command = commands.add_parser(name)
        command.add_argument("plan", type=Path)
        command.add_argument("sha256")
    command.add_argument("artifacts", type=Path)
    command.add_argument("records")
    command.add_argument("checksum")
    command.add_argument("--corrections", nargs=2, metavar=("PATH", "SHA256"))
    args = parser.parse_args()
    if args.command == "freeze":
        inputs = decode(args.inputs.read_bytes())
        fields(inputs, "config worlds")
        parent = read_lock(Path(args.parent[0]), args.parent[1]) if args.parent else None
        plan = build(inputs["config"], inputs["worlds"], parent)
        freeze(args.output, plan)
    else:
        plan = read_lock(args.plan, args.sha256)
    if args.command != "audit":
        config = plan["config"]
        result = dict(protocol=digest(plan), phase=config["phase"], minimum_clusters=minimum_clusters(config),
                      planned=len(plan["cells"]), gaps=[k for k, arm in config["arms"].items() if "gap" in arm])
    else:
        review = audit(plan, records(args.records, args.checksum), args.artifacts,
                       records(*args.corrections) if args.corrections else [])
        result = summarize(plan, review)
        result["records_sha256"] = args.checksum
        result["corrections_sha256"] = args.corrections[1] if args.corrections else None
    print(encode(result).decode("ascii"))
    return int(result.get("use") == "hold")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, KeyError, ValueError, TypeError, RecursionError, ArithmeticError) as error:
        # A parser error can contain private text or a machine-specific path.
        print(f"Invalid or unavailable paired evidence ({type(error).__name__}).", file=sys.stderr)
        sys.exit(2)
