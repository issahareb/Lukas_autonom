# Offline behavior reference

From `artifacts/api-server` run `node --test bench/regression/*.test.mjs`, then
`node bench/regression/verify.mjs`. For an optional private JSONL with one row per
attempt, append a **new** file path. Rows contain only identifiers and verdicts.
A null provider request ID means no model was involved.

The reference is the intersection of two identical clean captures (all 181
cases passed both times) on [6247020](https://github.com/issahareb/Lukas_autonom/tree/6247020f5ae409f9c5920da944e8b1308b086168).
The captures matched byte for byte after excluding elapsed milliseconds.
`manifest.json` pins the inputs and Git objects. To reproduce, use a detached
checkout of that revision, install its locked dependencies and copy only this
directory into its bench directory. Run the same verifier there. The additional
lease tests require a candidate with that implementation. Fixture changes
need a reviewed migration that also runs the prior fixtures against the candidate.
Do not regenerate expected outcomes from a candidate that failed verification.

The check requires every prior case to pass individually, rejects duplicates, and
guards ranking, contamination, routing and memory query counts separately. The test
process drops provider configuration and blocks non-loopback Node TCP connections.
Run trusted repository code in isolation. This guard is not an OS sandbox.
Use a new process for each replay. SQL, restart and browser checks run separately.

An offline smoke result measures deterministic behavior only. It cannot establish
the quality of generated answers or the absence of dependency advisories. Since
runner 1.1.0, a missing audit is unmeasured and excluded from measured weight.
The dedicated online CI audit remains independent. Only an explicit
`LUKAS_BENCH_AUDIT=1` outside npm offline mode requests a registry report.

## Overlapping deployments

Run `node artifacts/api-server/bench/regression/live-actions.mjs` from the root
with the same disposable local PostgreSQL setup as the [agency tests](../agency/README.md).
One process holds nested Personal and Enterprise reservations while a second
starts recovery twice. Also run the agency restart test to check the opposite
case, where a worker actually dies.

While dispatches overlap, one extra PostgreSQL session per ledger holds a
session advisory lock. Deploy behind a direct or session-pooled connection.
Transaction pooling cannot guarantee session ownership. Keep sufficient pool
capacity. Draining a legacy worker allows a one-hour grace period. A periodic
check escalates abandoned reservations to operator review without retrying.
If a connection dies during dispatch, review the provider record even if the
local call reports an error. For rollback, first pause dispatches, drain active
workers and reconcile open actions. Keep the delivery and action tables. Older
releases may retry unconfirmed messages or misclassify live workers.

## Comparing different agents

Use the [paired protocol](../paired/README.md) for a predeclared comparison
across systems. This offline behavior reference checks changes within L.U.K.A.S.
It cannot establish a ranking against another product.

## Access and restart evidence

Use an isolated checkout with dependencies installed and a disposable local
PostgreSQL cluster. Set `ADMIN_DATABASE_URL` privately to its loopback
`/postgres` database. The test administrator must be able to create and drop
temporary roles and databases. Use one dedicated cluster per run with at
least 48 free non-reserved connection slots after the control connection.
The four service instances can each use eight connections. A cluster lock
keeps a second copy of this launcher from starting on the same cluster.
Other clients can still exhaust capacity, so use a separate cluster for
independent work. A capacity failure never counts as an access denial.
Keep real accounts and provider keys out of this environment. From the
repository root, choose a new private destination.

```sh
umask 077
node services/enterprise/build.mjs
(cd artifacts/api-server && node build.mjs)
checks=artifacts/api-server/bench/regression
SOAK_SECONDS=0 node "$checks/soak.mjs" ./access-smoke
node "$checks/soak-review.mjs" ./access-smoke 0
```

Zero seconds exercises the restart paths only. For a sustained run use a
fresh directory and a positive duration such as `21600`. The duration is a
target for **each** track. Start and stop times differ across processes.
Report the actual common observation interval from `overlapMs` separately.
A short smoke test may have zero overlap. Planned restarts and expected HTTP
denials are counted separately from failures. These are access and recovery
checks under light load. They do not measure throughput or production uptime.

### Thirty continuous days

This is an optional manual test on an existing, dedicated machine. Do not
launch it from CI or against a production database. First run the quick check
above and confirm the machine can keep its clock, power, disk space and
database available for the full interval. Disable sleep. Use an operator
session that survives a terminal disconnect. Retain the launcher output
privately. A lost database connection or a worker failure invalidates the run.
Do not rotate the build, update dependencies or restart the controller.

Choose the observation requirement before starting. The commands below
allow ten extra minutes for startup skew across three processes. The reviewer
requires at least 2,592,000,000 milliseconds shared by all three processes.
Even a one-millisecond gap below the target fails. Each track must also
finish its full declared duration. The maximum setting is 31 days. Use
decimal seconds. The command can take slightly longer than the target.

```sh
SOAK_SECONDS=2592600 node "$checks/soak.mjs" ./access-month
node "$checks/soak-review.mjs" ./access-month 2592000 --require-common 2592000
```

For shorter trials, `--require-common SECONDS` sets the desired overlap.
The 30-day floor applies automatically when the recorded duration is at
least 30 days, even if a reviewer specifies a lower minimum. Time is
measured with monotonic process clocks and checked against UTC. The clock
and the host remain within the operator's trust boundary.

The personal track restarts hourly and checks credential and profile
persistence. The role track rotates hourly restarts between two installations
and checks both database grants and application permissions. The document
track restarts one process about every 15 minutes while its peer stays up.
The controller requests orderly cleanup on interruption or the first failed
track. A sudden machine shutdown can still leave local fixtures behind.
Preserve incomplete evidence and inspect the dedicated test cluster. Never
concatenate separate runs. Use a fresh directory for a new attempt.

### Reviewing a capture

Keep all three original JSONL files, `summary.json` and an exact private copy
of the tested build, including the compiled bundles. To review a capture
on another machine, use a minimum duration in seconds and the trusted build.

```sh
node "$checks/soak-review.mjs" "$EVIDENCE" 21600 "$TESTED_BUILD"
```

The reviewer reads fixed paths only and requires no database or network.
It recomputes file hashes, counters, timestamps and totals. New logs share
one random run ID. Per-track hashes cover the driver, executable bundles
and the access rules exercised by the test. The complete summary appears
only after successful review. Historical builds used smaller file lists
without a run ID. The reviewer recognizes those exact writers by digest
and retains their seven-day limit. Those captures cannot meet the new
30-day requirement. Changed source, a missing observation, a swapped
track or inconsistent totals invalidate the check.
Archive the summary checksum independently. Local checksums alone cannot
establish who conducted a run or prove that a private build was authentic.

## Cost reconciliation

The signed usage export includes per-period `reconciliation` totals. The normal
receipt path records one internal attempt ID before inference, a provider
request ID when exposed, and the budget account reference, hold ID and maximum
when available. Provider response object IDs stay separate. Historical rows
without these fields remain readable. Storage is additive in the existing JSON
column. No model content, keys or provider headers are copied into these fields.

To inspect a **private** file from the repository root, run
`node --import tsx artifacts/api-server/bench/regression/costs.mjs path/to/charges.json`.
Use a JSON object with the following fields.

- `calls` contains the selected raw usage rows from `quellen.aufrufe`. Select a
  consistent task population and verify the source digest before analysis.
- Optional `invoices` contains operator-verified entries with `currency` equal to
  `USD`, `billedMicros` in integer millionths of a dollar, `account` equal to the
  receipt's opaque account reference, `route` equal to `JSON.stringify([provider,model])`,
  the actual provider `requestId` and the corresponding local `attemptId`.
- Optional `rates` sets one `perMillionMicros` object per `route`, with integer
  micro-USD rates per million `fresh`, `read`, `write` and `output` tokens.
- Optional `extras` follows the `RequestCharge` interface in
  [reconcile.ts](../../../../lib/lukas-core/src/usage/reconcile.ts). Include
  separately metered tools, helpers, judges, and infrastructure when available.

The CLI reports aggregates only and never modifies a hold. Unknown totals are
null. Infrastructure stays separate. Provider-reported prices are rounded to
the nearest micro-USD per request, independently of invoice totals. A missing
request ID, unknown bill, disputed attribution or open hold blocks eligibility.
Eligibility is only an accounting prerequisite. Comparisons also require
matched tasks, verified quality, complete coverage and uncertainty estimates.
The old token comparisons are observations about tokens, not invoice savings.
