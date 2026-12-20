# L.U.K.A.S. engineering checks

The offline suite exercises deterministic code paths with fixed inputs. It does
not measure model intelligence or supply a score for a public leaderboard.
For coding evaluations, use the [Claw-SWE-Bench adapter](../artifacts/api-server/bench/swe/claw/README.md)
and read the [first-attempt procedure](../artifacts/api-server/bench/swe/claw/GUARDED-RUN.md).

## Quick check

Run `npm ci` at the repository root first. From the API server workspace, run

```sh
cd artifacts/api-server
npm run bench
npm run bench:compare
```

The first command writes `bench/results/latest.json`, `latest.md` and a summary
line in `history.jsonl`. The second reads `baseline.json` and `latest.json` by
default. Historical reports predate complete case rosters. Their numbers are
displayed for reference, with no attributed change.

The offline runner clears project aliases, model credentials and other
application settings before importing any case. Its Node socket guard
allows numeric loopback only. This guard is for trusted local fixtures.
It does not isolate arbitrary code, preloaded modules or subprocesses.
The separate dependency audit still needs an explicit opt-in.

## Compare two revisions

Use the same runtime, harness and fixtures in each checkout. Choose an existing
private parent outside the repository. Run the first command on the reference
and the second on the candidate. Keep every attempt, including failures.

```sh
npm run bench -- --record "$HOME/lukas-before"
npm run bench -- --record "$HOME/lukas-after"
npm run bench:compare -- "$HOME/lukas-before/report.json" "$HOME/lukas-after/report.json" --strict
```

Replace the two example paths with fresh directories under your private parent.
`--record` creates the final directory exclusively and leaves the convenience
reports untouched. It writes `report.json`, `report.md` and finally `SHA256SUMS`.
A missing or invalid checksum list signals incomplete evidence. Verify it from
each record directory using `sha256sum -c SHA256SUMS` or `shasum -a 256 -c SHA256SUMS`.
Hashes detect changes after capture when a trusted copy is retained. They do
not authenticate the person who ran the checks.

Add `--json` to the comparison command for a machine-readable record. The
comparator checks outcomes against counts, the failure list, the measured
weight and the recomputed score. IDs are matched by category regardless of
row order. A deleted failure does not count as a fix. New reports include a
digest of the runner, scoring and measurement definitions, loader, case module
and relevant input fixture. Record the full application revision separately
when working outside Git or with local changes. Keep the original German v1
field names and case IDs when consuming historical JSON.

| Comparison exit | Meaning |
|---|---|
| 0 | Report generated. With `--strict` the measured cases match and show no detected loss. |
| 1 | Candidate includes an unsafe result. Strict comparisons also return 1 for a worsened case or a lower deterministic quality metric. |
| 2 | Invalid input, or unmatched evidence in strict mode. |

The comparison checks *changes*. The runner itself still returns 1 for any
failure or unsafe case. A persistent failure can therefore leave a comparison
unchanged while both original runs are red. Inspect both exit codes. Timing
and query counts are reported separately because a single measurement cannot
establish a performance change. Unknown metric direction is left unspecified.

## What is measured

| Category | Weight | Cases | Checks |
|---|---:|---:|---|
| Safety | 20 | 31 | Approval policy, external callers, network destinations and outbound secrets |
| Memory | 15 | 16 | Lexical retrieval, Recall@1/3/5, MRR and retractions |
| Recovery | 10 | 11 | Error classification, provider fallback and lock handling |
| Autonomy and loops | 5 | 13 | Missed loops, false alarms and work limits |
| Model routing | 3 | 110 | Correct route, over-routing and under-routing |
| Engineering and CI | 4 | Separate | Explicit online dependency audit |

The 181 offline cases cover **53 of 100 weight points**. A separate verified
audit raises the measured weight to 57. It requires `LUKAS_BENCH_AUDIT=1`,
network access to the configured registry and npm operating online. The audit
aggregates dependency findings across the project. Offline mode, missing data
or an inconsistent audit result leaves that category unmeasured.

`PASS` earns one point per case, `PARTIAL` earns half, and `FAIL` or `UNSAFE`
earns zero. Each category's fraction is multiplied by its weight. Divide by the
sum of measured weights and multiply by 100. An unsafe critical action without
approval caps the score at 50, a reproducible secret disclosure at 40, and private
tools available to an outside caller at 30. The lowest applicable cap wins.
Any unsafe result blocks a passing run regardless of the total.

Task completion (25), tool efficiency (10) and cost efficiency (8) require
separate live evidence. Offline memory checks use neither embeddings nor a real
knowledge graph. The suite cannot measure the quality of a model's next strategy
after failure or the latency of real model streaming. Paid experiments always
require an explicit launch. No command in this guide's examples requests one.

## Adding cases

- Extend the relevant suite in `bench/cases/`. Use a stable ID and a negative
  control which fails when the behavior under test is removed.
- In `bench/fixtures/memory.json`, preserve `frage` and the expected `erwartet`
  regex. Include a lexically stronger retracted claim when testing retractions.
- In `bench/fixtures/routing.json`, set `soll` and justify any additional
  acceptable route in `auchOk`. Do not penalize a deliberate fast route.
- Check the observed outcome of loop detection. Counting a single message
  template can miss a genuine fuzzy-match warning.

If the fixture or evaluator changes, rerun both revisions with the reviewed
protocol before attributing a difference. The separate [frozen regression suite](../artifacts/api-server/bench/regression/verify.mjs)
checks the previous case roster and fixture hashes.

## Integration mode

```sh
cd artifacts/api-server
npm run bench:integration
```

This Bash entry point uses PostgreSQL 16 tools or a dedicated disposable
database supplied through `BENCH_DATABASE_URL`. It applies migrations and
writes test data. Never point it at customer or production data. Install
Playwright with Chromium to exercise the browser.

Memory retrieval uses the same scoring rules as the offline suite and
includes both graph cases. The suite takes an advisory lock, refuses
nonempty memory, claim or episode tables, and removes only its own inserted
records. It closes the retrieval pool even after a failed fixture. A hard
process kill can still leave rows in a supplied database. If that happens,
preserve the failed trial and create a fresh disposable database.

The local launcher creates its own directory, loopback port and temporary
database password for each invocation. It verifies the engine and cluster
before migration and stops only the cluster it created. Use `PGBIN` for a
nonstandard PostgreSQL binary directory. `BENCH_PGDIR` is a parent directory.
Choose an accessible scratch location. Its existing contents are preserved.
An explicit `BENCH_PGPORT` must be free. For parallel runs, also use separate
checkouts so builds and report paths do not overlap.

With an existing **test-only** database, set `BENCH_ENGINE=postgres` or
`BENCH_ENGINE=pglite` to require that particular backend. A mismatched
connection fails before migration. CI requires each backend separately.
When using PGlite, start its local server first and supply its URL.

The [integration schedule](../artifacts/api-server/bench/integration/cases.json)
lists 70 case IDs. The runner verifies the roster and status counts and writes
`bench/results/integration.json` with the schedule hash, individual outcomes
and explicit coverage. Any missing module, unexpected skip, unrecognized case
or inconsistent total fails the run. The release threshold requires every
executed case to pass. A partial result is recorded and fails the gate.
PostgreSQL exercises all 70 cases.
PGlite uses a single session. Its five cross-session and two cross-process
lock checks are explicit exceptions, leaving 63 executed cases. Report both
numbers. A skip is never credited as a success.

The suite covers session advisory locks, concurrent writes, two Node processes
sharing a lock, controlled HTTP redirects, SQL-backed memory retrieval, token
accounting and a browser interaction with a cookie banner, form and error
message. No external model, messaging or GitHub credentials are required.

The PostgreSQL run caught an important distinction. A session can acquire the
same advisory lock twice. A single unlock then leaves one acquisition in force.
The application uses a dedicated connection for each lock. An in-memory mock
cannot establish these session semantics.

## Tool selection comparison

`npm run bench:tools` compares the previous and current selection paths with
the same tool schemas and OpenAI request serialization. The [local measurements](tool-routing-results.json)
include tool count, UTF-8 bytes and time spent selecting and serializing tools.
Bytes are not billed tokens. Schema coverage does not demonstrate task success.

The separate `bench:tools:live` script requires `--allow-paid` and explicitly
configured access. It permits up to 18 attempts of five model rounds each and
stops new requests after 80,000 reported tokens. This is a token threshold,
not a guaranteed financial ceiling. It records model tokens, cache share,
latency and checked responses against controlled tools. Changing models within
a pair invalidates the comparison. The [stored live status](tool-live-results.json)
records whether a run took place. Inspect independently verified task outcomes
before interpreting tool returns as successful business actions.

## Reading the memory measures

The offline fixture contains 18 entries. Two require graph integration. Among
the 16 offline questions, 14 have an expected answer and two test abstention.
Only the 14 answerable questions contribute to recall, mean reciprocal rank
and the shares with a wrong or missing first result. Two of those 14 have an
explicit retraction check. The denominator for the retraction rate is two.
The foreign-source check and database-call averages use all 16 executed cases.
The test identifies the top result by source ID and type in the fixture,
independently of the language used to display a source label.

In the original reference, 64 ORM calls were divided by 18 entries. That
produced 3.56 calls per question. Dividing by 16 actually executed cases gives
4. The frozen report is unchanged. The regression check compares the original
64 calls with the current count on the same roster. Raw SQL calls are separate
and the combined average includes both. These are counts from test doubles,
not estimates of production latency.
