# Checking learning, permissions and recovery

[Independent review](INDEPENDENT-REVIEW.md) · [Security model](../SECURITY-MODEL.md) · [Recovery](OFFLINE-RECOVERY.md)

These are internal regression results. The reference revision is `e9c7ce32`.
Run the checks on the exact candidate commit and retain its full hash, the
lockfile, configuration without secrets, command output and any failures.

## What changed in the checks

| Question | Reference behavior | Candidate behavior | Limit |
|---|---|---|---|
| Can a correction help on a different task? | A topic correction about Aster invoices was missing from the lessons for Dawnflower invoices. | With the alias explicitly configured, the full system prompt contains the prepayment instruction after feedback. It is absent before feedback, for Redwood invoices and after pausing recall. | This checks context selection. A model may still ignore the instruction. |
| Can an older note survive unrelated additions? | A semantic-only match was found at 499 newer notes and lost at 500. | The automobile note is retrieved for “car repairs” with 0, 499, 500 and 10,000 newer notes. A retired note stays out. | Synthetic two-dimensional vectors test retrieval logic. They do not measure real embedding quality. |
| Does success affect reusable procedures? | The existing trial procedure advanced after two successful trials and was downgraded after two failures. | The same lifecycle passes. Existing approval rules still apply. | Trial outcomes depend on the quality of the success check. No parameter training occurs. |
| Do external reads still matter after a restart? | The PostgreSQL test covered 11 sources. | It covers 15 source paths including attachments, video, company knowledge and recalled external evidence. | A timestamp is scoped and expires. Unlabelled history and free-form copies can lose attribution. |

Semantic retrieval scans live JSONB vectors in PostgreSQL and adds up to 40
candidates before ordinary ranking and evidence checks. It transfers IDs
instead of all vectors. Work grows with row count and vector dimensions.
Measure latency and database CPU at your actual dimensions before scaling.
External embedding requests require a permitted route and credentials.
Lexical, graph and recent retrieval remain available without embeddings.

## Reproduce with synthetic data

Follow the [offline preparation](OFFLINE-REVIEW.md). Use a disposable checkout
and empty, isolated PostgreSQL clusters on loopback. Keep customer data, real
provider tokens and production URLs off this machine. Install dependencies
from the lockfile first. The admin role must be able to create and drop test
databases. Use a fresh shell with no inherited application configuration.
From the repository root, run the following with network egress denied
except for loopback. The strict dependency advisory lookup is separate.

```sh
set -eu
npm run typecheck:libs
(
  cd artifacts/api-server
  node scripts/check-memory-offline.mjs
  node scripts/check-model-routing.mjs
  node scripts/check-live-session.mjs
)
: "${ADMIN_DATABASE_URL:?Set the disposable loopback test cluster}"
node artifacts/api-server/bench/regression/personal-feedback.mjs
node artifacts/api-server/bench/regression/memory-integrity.mjs
node artifacts/api-server/bench/regression/host-command-policy.mjs
node artifacts/api-server/scripts/check-source-marks.mjs
node artifacts/api-server/scripts/check-skill-learning-sql.mjs
```

For recovery, set `RECOVERY_ADMIN_URL` to a second disposable cluster with
its own data directory. Use matching PostgreSQL tools on PATH or set
`ENTERPRISE_PG_BIN`. Require `distinctCluster: true` in the output.

```sh
set -eu
: "${ADMIN_DATABASE_URL:?Missing test source}"
: "${RECOVERY_ADMIN_URL:?Missing independent test target}"
node services/enterprise/build.mjs
node artifacts/api-server/bench/regression/archive-recovery.mjs --expanded
node lib/db/backup-probe.test.mjs
node services/enterprise/backup.test.mjs
```

A local PostgreSQL 17 rehearsal restored 20,019 synthetic rows in 22 tables
and four sequences, verified four actions, quarantined two flows, blocked
two application starts and produced zero automatic resends. One row written
after the snapshot was absent as expected. The clusters shared one physical
host. This does not establish a production recovery time or guarantee a
successful cutover after physical host loss.

## Handover and acceptance

1. Have a second operator reproduce a clean install from the pinned revision
   using [operations](../operations/README.md). Record the actual SSH login,
   approval and model routing configuration without exporting secrets.
2. Keep recovery keys, backups and repository access under separate custody.
   A second authorized person should be able to restore a **review copy**
   using [the recovery guide](OFFLINE-RECOVERY.md) with the primary host
   unavailable. Record elapsed time, last confirmed write and reconciliation
   decisions. Keep external delivery disabled throughout the exercise.
3. Before claiming better outcomes, have an independent reviewer choose
   unseen tasks. Freeze model, token limits, tools and budgets. Compare
   identical starting states with and without the reviewed corrections.
   Record correct actions, wrong transfers, abstentions, blocked attempts,
   time, cost and failures. Require no lost authorization checks and report
   regressions alongside gains. This model evaluation remains outstanding.
4. Record the reviewer, date, scope, limitations, failures and follow-up
   owner. Report sensitive findings through the [security policy](../../SECURITY.md).
   An external assessor and a real backup custodian must verify their own work.

## Scaling semantic candidate selection

The optional lookup uses a transaction-local statement timeout of at most
two seconds on PostgreSQL. If it times out, the caller keeps the other
candidates, including recent vectors, and logs a warning. A relevant older
record may then be missed. The timeout covers the SQL statement, excluding
connection wait, embedding generation and the rest of the response.

The portable JSONB path requires no new column. Large installations can
avoid unpacking every JSON number for every query by using a stored
pgvector column. Both paths apply cosine similarity and recheck the
selected records against their current source data. The optional column
uses more disk and backup space. It also contains sensitive derived data.

1. Test on a disposable PostgreSQL copy with pgvector available in the
   public schema. Check the real dimensions, malformed vectors, restore
   environment and reserved maintenance window with the database owner.
2. Review [the optional DDL](optional-memory-vector.sql). It locks and rewrites
   the table. The application never installs extensions or executes the file.
   Deploy it only after backup, restore rehearsal and explicit operator approval.
   The app detects the generated column automatically. Removing that extra
   column in a planned maintenance window restores the portable search path.
3. Rehearse both modes with a loopback test admin URL. The second command
   creates the extension in a new disposable database and requires the
   pgvector package on that test server. No product database is involved.

```sh
node artifacts/api-server/bench/regression/semantic-storage.mjs
node artifacts/api-server/bench/regression/semantic-storage.mjs --vector
```

The native fixture uses 10,000 synthetic distractors with 1,024 dimensions.
It also checks an embedding update, retirement, invalid data and isolation
of the timeout. The printed time is a single local lookup. Results on real
hardware and workloads will vary.
