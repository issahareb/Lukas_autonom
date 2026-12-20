# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Reconcile two private, normalized GLM-5 receipt exports without sharing IDs."""
import argparse
from collections import Counter
import csv
from decimal import Decimal, localcontext
import json
import os
from pathlib import Path
import re
import stat

HEADER = ["receipt_sha256", "input_tokens", "cache_tokens", "output_tokens", "usd"]
TOKEN_FIELDS = HEADER[1:4]
MAX_ROWS = 100_000
MAX_BYTES = 32 * 1024 * 1024
MILLION = Decimal(1_000_000)


def amount(value):
    if value == "":
        return None
    if not re.fullmatch(r"[0-9]{1,10}(?:\.[0-9]{1,18})?", value):
        raise ValueError("bad amount")
    return Decimal(value)


def tokens(value):
    if value == "":
        return None
    if not re.fullmatch(r"[0-9]{1,12}", value):
        raise ValueError("bad count")
    return int(value)


def read_csv(path):
    # Only plain, normalized files. Never load credentials or raw proxy logs.
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    rows = []
    with os.fdopen(fd, "r", encoding="utf-8-sig", newline="") as source:
        meta = os.fstat(source.fileno())
        if not stat.S_ISREG(meta.st_mode) or meta.st_size > MAX_BYTES:
            raise ValueError("invalid file")
        reader = csv.reader(source, strict=True)
        if next(reader, []) != HEADER:
            raise ValueError("bad header")
        for line in reader:
            if len(line) != len(HEADER) or len(rows) >= MAX_ROWS:
                raise ValueError("bad row")
            key, inp, cache, out, usd = line
            if key and not re.fullmatch("[0-9a-f]{64}", key):
                raise ValueError("bad key")
            inp, cache, out = tokens(inp), tokens(cache), tokens(out)
            if cache is not None and inp is not None and cache > inp:
                raise ValueError("impossible cache count")
            rows.append(dict(zip(HEADER, (key, inp, cache, out, amount(usd)))))
    if not rows:
        raise ValueError("empty export")
    return rows


def total(values):
    return None if None in values else sum(values, Decimal(0))


def money(value):
    return None if value is None else format(value, "f")


def summarize(rows):
    counts = {k:sum(r[k] is not None for r in rows) for k in HEADER[1:]}
    values = {k:sum(r[k] for r in rows) if counts[k] == len(rows) else None for k in TOKEN_FIELDS}
    plain = None
    if values["input_tokens"] is not None and values["output_tokens"] is not None:
        plain = (Decimal("1.20") * values["input_tokens"] + Decimal("3.84") * values["output_tokens"]) / MILLION
    return {"rows":len(rows), "populated":counts, **values,
            "reported_usd":money(total([r["usd"] for r in rows])),
            "reference_uncached_usd":money(plain)}


def compare(local, proxy):
    """Exclude a duplicated key on both sides. Never pair by time or by ordinal position."""
    a, b = (Counter(r[HEADER[0]] for r in rows if r[HEADER[0]]) for rows in (local, proxy))
    repeated = {k for k in a.keys() | b.keys() if a[k] > 1 or b[k] > 1}
    common = (a.keys() & b.keys()) - repeated

    def partition(rows):
        groups = {k:[] for k in ["no_id","ambiguous","unmatched","matched"]}
        by_id = {}
        for r in rows:
            key = r[HEADER[0]]
            label = "no_id" if not key else "ambiguous" if key in repeated else "matched" if key in common else "unmatched"
            groups[label].append(r)
            if label == "matched":
                by_id[key] = r
        return {k:summarize(v) for k,v in groups.items()}, by_id

    left, x = partition(local)
    right, y = partition(proxy)
    disagreement, unknown = {}, {}
    for k in HEADER[1:]:
        known = [key for key in common if x[key][k] is not None and y[key][k] is not None]
        disagreement[k] = sum(x[key][k] != y[key][k] for key in known)
        unknown[k] = len(common)-len(known)

    local_total, proxy_total = summarize(local), summarize(proxy)

    def difference(lhs, rhs):
        if lhs is None or rhs is None:
            return None
        return money(Decimal(lhs)-Decimal(rhs))

    paired = bool(common) and len(local)==len(proxy)==len(common)
    return {"unique_pairs":len(common), "duplicated_keys":len(repeated),
            "pair_mismatches":disagreement, "pair_unknown":unknown,
            "fully_matched":paired and not any(unknown.values()) and not any(disagreement.values()),
            "local":{"all":local_total, **left}, "proxy":{"all":proxy_total, **right},
            "local_minus_proxy_usd":difference(local_total["reported_usd"],proxy_total["reported_usd"]),
            "matched_local_minus_proxy_usd":difference(left["matched"]["reported_usd"],right["matched"]["reported_usd"]) if common else None,
            "reference_minus_proxy_usd":difference(local_total["reference_uncached_usd"],proxy_total["reported_usd"])}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("local",type=Path)
    p.add_argument("proxy",type=Path)
    p.add_argument("--expected-count",type=int,required=True)
    args = p.parse_args()
    if not 1 <= args.expected_count <= MAX_ROWS:
        p.error("Invalid expected number of requests")
    try:
        if args.local.samefile(args.proxy):
            raise ValueError("same export")
        with localcontext() as ctx:
            ctx.prec=50
            report = compare(read_csv(args.local),read_csv(args.proxy))
    except (ValueError, OSError, csv.Error, ArithmeticError):
        p.error("Need two different normalized receipt files with valid fields")
    report["expected_count"]=args.expected_count
    report["expected_pairs"]=report["unique_pairs"]==args.expected_count
    print(json.dumps(report,sort_keys=True,indent=2,allow_nan=False))
    return 0 if report["fully_matched"] and report["expected_pairs"] else 3


if __name__=="__main__":
    raise SystemExit(main())
