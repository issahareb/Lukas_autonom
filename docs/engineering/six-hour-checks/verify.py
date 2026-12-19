# SPDX-License-Identifier: AGPL-3.0-only
"""Check the supplied time series and counts offline. No model or server is invoked."""
import csv
from datetime import datetime
import hashlib
import io
from pathlib import Path
import re
from statistics import median


TABLE = "49775ef836222cca5558234d3c4af1d022bc06e5703acb09f7e309dcbb509bde"
HEADER = ("scope row utc elapsed_ms cycles_or_checks responses expected_denials_or_conflicts "
          "restarts transfers privilege_checks startup_to_port_ms finished").split()
# Start (UTC), sample count, terminal counters for responses, expected errors and restarts.
SCOPES = {
    "schemas": ("10:01:48.117", 359, (52049, 17422, 24)),
    "roles": ("10:01:50.377", 361, (12248, 5040, 6)),
    "personal": ("10:01:56.378", 361, (1457, 361, 6)),
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def utc(value):
    require(re.fullmatch(r"2026-12-19T\d\d:\d\d:\d\d\.\d{3}Z", value), "Invalid UTC")
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def counter(value):
    if value == "":
        return None
    require(re.fullmatch(r"0|[1-9][0-9]*", value), "Expected an unsigned integer")
    return int(value)


def check_table(text):
    rows = csv.reader(io.StringIO(text), strict=True)
    require(next(rows, None) == HEADER, "Unexpected columns")
    results = {}
    starts = []
    ends = []
    for group, (start, count, final) in SCOPES.items():
        since = utc("2026-12-19T" + start + "Z")
        starts.append(since)
        last_ms = prev = restarts = gap = 0
        boots = []
        for i in range(1, count + 1):
            row = next(rows, [])
            label = f"{group} observation {i}"
            require(len(row) == len(HEADER) and row[:2] == [group, str(i)], label + " missing or out of order")
            end = utc(row[2])
            wall_ms = round((end - since).total_seconds() * 1000)
            elapsed, n, responses, denied, new, grants, priv, boot, done = map(counter, row[3:])
            require(None not in (elapsed, n, responses, denied, new, done), label + " incomplete")
            require(last_ms < elapsed <= last_ms + 65_000 and abs(wall_ms - elapsed) <= 1000, label + " time")
            require(done == int(i == count) and restarts <= new <= restarts + 1, label + " completion or restart")
            if group == "schemas":
                require(n > prev and grants == (n + 19) // 20 and priv is boot is None, label + " transfer")
                require(responses == 10 + n * 12 + grants * 2 + done * 21, label + " responses")
                require(denied == 4 + n * 4 + grants + done * 7, label + " denials")
                require(elapsed // 960000 <= new <= 1 + elapsed // 900000, label + " cadence")
            elif group == "roles":
                require(n == i - done and priv == n * 2 and grants is boot is None, label + " privileges")
                require(responses == 8 + n * 34 and denied == n * 14, label + " responses")
                require(new == int(n >= 2) + (n - 1) // 60, label + " cadence")
            else:
                require(n == i and grants is priv is None and boot is not None, label + " profile")
                require(new == (i - 1) // 60 and (new > restarts) == (boot > 0), label + " cadence")
                require(responses == 3 + n * 4 + 2 * min(new, 5) and denied == n, label + " responses")
                if boot:
                    require(boot <= elapsed - last_ms, label + " startup time")
                    boots.append(boot)
            gap = max(gap, elapsed - last_ms)
            last_ms, prev, restarts = elapsed, n, new
        require(min(elapsed, wall_ms) >= 21_600_000, group + " shorter than six hours")
        require((responses, denied, restarts) == final, group + " totals")
        if group == "personal":
            require(len(boots) == 6 and median(boots) == 3964, "Unexpected startup times")
        results[group] = (responses, denied, restarts, elapsed, gap)
        ends.append(end)
    require(next(rows, None) is None and max(starts) < min(ends), "Extra rows or non-overlapping runs")
    return results


def main():
    data = Path(__file__).with_name("observations.csv").read_bytes().replace(b"\r\n", b"\n")
    require(hashlib.sha256(data).hexdigest() == TABLE, "Changed table")
    rows = check_table(data.decode("ascii"))
    for name, (calls, errors, boots, elapsed, gap) in rows.items():
        print(f"{name:9} {calls:5} responses, {errors:5} expected denials/conflicts, {boots:2} restarts, "
              f"{elapsed/1000:.3f} s observed, longest interval {gap/1000:.3f} s")
    totals = [sum(v[i] for v in rows.values()) for i in range(3)]
    require(totals == [65754, 22823, 36], "Totals differ")
    print("Verified 1,081 supplied observations. Three overlapping local checks, each at least six hours.")
    print("65,754 HTTP responses, 22,823 expected denials/conflicts, 36 planned restarts.")
    print("These counters do not establish production uptime or an independent review.")


if __name__ == "__main__":
    main()
