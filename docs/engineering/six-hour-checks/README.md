# L.U.K.A.S. access and restart checks over six hours

[Project README](../../../README.md#how-it-is-tested) · [Observations](observations.csv) ·
[Offline check](verify.py) · [Tested revision](https://github.com/issahareb/Lukas_autonom/tree/c2a9ed513d899c1352addc60a2becd89e8883625)

**All three access tests passed on 19 December 2026.** The checks covered
document permissions, database roles and personal profile retention across
**36 planned process restarts**. The test drivers checked **65,754 HTTP
responses**. They ran in parallel, so they cover one six-hour window.

| Test | Responses | Expected denials or conflicts | Restarts |
|---|---:|---:|---:|
| Document access across two schemas | 52,049 | 17,422 | 24 |
| Two databases with restricted roles | 12,248 | 5,040 | 6 |
| Personal profile and sign-in | 1,457 | 361 | 6 |
| **Total** | **65,754** | **22,823** | **36** |

The 22,823 expected denials and conflicts are part of the total. For
example, after a document changed hands, an edit using the previous
revision had to return HTTP 409. A key from the other installation had
to return HTTP 401. A staff member without write permission had to get
HTTP 403. The test checked the expected status for each request.

## What ran

- **Document access.** Two application processes used different schemas
  on the same local PostgreSQL service. The [test driver](https://github.com/issahareb/Lukas_autonom/blob/c2a9ed513d899c1352addc60a2becd89e8883625/services/enterprise/isolation.test.mjs)
  completed 4,299 cycles and transferred document access 215 times. One
  process restarted while its peer stayed up.
- **Database permissions.** A separate fixture used two databases and
  distinct restricted roles on a local PostgreSQL 19 cluster. It recorded
  720 permission checks in 360 cycles, including checks after role changes
  and account suspension. The application matched the release. Four of
  23 inputs were local test files used for setup and recording.
- **Personal installation.** The driver checked service health, authenticated
  readiness and profile access 361 times. It compared the profile, sign-in
  credential and vault key after each restart. All 361 anonymous profile
  reads were denied. The median time from starting the new process to its
  HTTP port accepting connections was 3.964 seconds. This excludes shutdown
  and subsequent readiness checks.

The project ran these checks on a single Linux test machine with Node.js
24.22.3 and synthetic data. The personal installation used PGlite 0.6.3.
No model calls, customer accounts or production databases were involved.

## Timing and exclusions

Each test started fresh with a target of 21,600 seconds. All three reached
that duration and exited normally. Three earlier series stopped before
their final checks. We excluded all 18 incomplete records and a separate
two-hour pilot. No time or responses from those attempts carry over.

| Scope in CSV | Start UTC | End UTC | Seconds recorded | Largest interval (s) |
|---|---|---|---:|---:|
| `schemas` | 10:01:48.117 | 16:01:50.565 | 21,602.000 | 63.000 |
| `roles` | 10:01:50.377 | 16:01:50.843 | 21,600.465 | 61.006 |
| `personal` | 10:01:56.378 | 16:02:00.706 | 21,604.328 | 64.607 |

The two-schema driver measured elapsed time in whole seconds. The other
drivers used milliseconds. Intervals measure gaps between observations,
including the time to the first sample. They do not measure outages.

## Check the numbers offline

From the repository root, use Python 3.11 or newer. The check uses only
the standard library and reads the CSV next to the script.

```sh
python3 -I -S -B docs/engineering/six-hour-checks/verify.py
```

The [CSV](observations.csv) contains **1,081 cumulative snapshots**.
Use the final row of each scope for totals. Adding every row would count
earlier work repeatedly. Empty fields are inapplicable. Restart counts
exclude the initial launch. A zero in `startup_to_port_ms` indicates a
personal check without a restart.

The [script](verify.py) checks the file hash, ordering, elapsed time,
sampling gaps, restart counts, per-cycle counters, final records and
combined totals. It makes no network requests and starts no services. To check the
publication, we compared all 1,081 rows with the original test logs. We
then changed, removed or duplicated rows in 42 copies. The consistency
checks rejected all 42 even with the initial file hash check disabled in the test harness.

## What remains open

This is a project-maintained test. The snapshots support an arithmetic
check. They cannot reconstruct the original responses or independently
establish who ran the tests. The original logs and two local drivers
remain private. The [review procedure](../INDEPENDENT-REVIEW.md#measure-elapsed-time)
describes how to repeat the two-schema test in a separate environment.

The observations cover planned process restarts on a single machine.
Production uptime, recovery after losing the host or disk, peak load
and an independent security review remain open.
