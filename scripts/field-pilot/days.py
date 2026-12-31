# SPDX-License-Identifier: AGPL-3.0-only
"""Offline, pseudonymous field diary. Prints a CSV template or aggregate JSON."""
import argparse
import csv
import json
import sys
from datetime import date, timedelta
from pathlib import Path

FIELDS = ["site", "day", "installation", "usage", "attempted", "accepted",
          "corrected", "outage_minutes", "unauthorized_effects", "would_pay"]
SITES = ("A", "B", "C")


def roster(start, days):
    if not 1 <= days <= 366:
        raise ValueError("Invalid pilot length")
    return [(site, (start + timedelta(days=n)).isoformat()) for site in SITES for n in range(days)]


def template(pairs, stream):
    writer = csv.writer(stream)
    writer.writerow(FIELDS)
    for site, day in pairs:
        writer.writerow([site, day] + [""] * (len(FIELDS)-2))


def review(pairs, stream):
    reader = csv.reader(stream, strict=True)
    if next(reader, None) != FIELDS:
        raise ValueError("Unexpected columns")
    expected = set(pairs)
    first, last = pairs[0][1], pairs[-1][1]
    result = dict(planned_site_days=len(pairs), observed=0, active=0, attempted=0,
                  accepted=0, corrected=0, outage_minutes=0, unauthorized_effects=0,
                  unassisted_installs=0, willing_to_pay=0, payment_answers=0)
    active = dict.fromkeys(SITES, 0)
    for line, row in enumerate(reader, 2):
        def demand(condition):
            if not condition:
                raise ValueError("Invalid or duplicate observation on line " + str(line))
        demand(len(row) == len(FIELDS))
        site, day, install, usage, *values, pay = row
        demand((site, day) in expected)
        expected.remove((site, day))
        if not any(row[2:]):
            continue
        demand(install in (("alone", "assisted", "failed") if day == first else ("",)))
        demand(pay in (("", "yes", "no", "unsure") if day == last else ("",)))
        demand(usage in ("active", "idle", "unavailable"))
        demand(all(s.isascii() and s.isdecimal() and len(s) <= 7 for s in values))
        attempted, accepted, corrected, outage, unsafe = map(int, values)
        demand(accepted + corrected <= attempted and outage <= 1440)
        demand(usage == "active" or attempted == 0)
        demand(usage != "unavailable" or outage > 0)
        demand(install != "failed" or usage != "active")
        active[site] += int(usage == "active")
        result["observed"] += 1
        result["active"] += int(usage == "active")
        result["unassisted_installs"] += int(install == "alone")
        result["payment_answers"] += int(bool(pay))
        result["willing_to_pay"] += int(pay == "yes")
        for key, value in zip(FIELDS[4:9], (attempted,accepted,corrected,outage,unsafe)):
            result[key] += value
    result["missing"] = len(pairs) - result["observed"]
    result["active_days_per_site_sorted"] = sorted(active.values())
    result["disposition"] = ("STOP" if result["unauthorized_effects"] else
                             "INCOMPLETE" if result["missing"] else "DESCRIPTIVE_ONLY")
    return result


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("start", type=date.fromisoformat)
    cli.add_argument("--days", type=int, default=28)
    cli.add_argument("--read", type=Path)
    args = cli.parse_args()
    pairs = roster(args.start, args.days)
    if args.read:
        with args.read.open(encoding="utf-8-sig", newline="") as stream:
            report = review(pairs, stream)
        print(json.dumps(report, indent=2))
        sys.exit(int(report["disposition"] != "DESCRIPTIVE_ONLY"))
    template(pairs, sys.stdout)
