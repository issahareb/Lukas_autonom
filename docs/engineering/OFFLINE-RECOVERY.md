# Restore an Enterprise archive after losing the source database

The [backup utility](../../services/enterprise/backup.mjs) can restore an
encrypted PostgreSQL archive to a **new review database** even when the
source server and its backup catalog are gone. It never switches traffic.
Use it on a separate, isolated PostgreSQL installation. Keep applications,
outgoing network access, integrations, schedulers and message delivery disabled.

## What to preserve in advance

- Keep the original database name, exact application revision, PostgreSQL
  major version, snapshot ID, snapshot time and SHA-256 digest of the encrypted
  file in an independently protected record. Verify the digest after transfer.
  The timestamp when a dump finishes can be later than its last included row.
- Move the completed `<id>.lukas` file off the host. Keep the 32-byte archive
  key separately. Preserve the installation's plugin key, identity settings,
  role grants and other service configuration through a separate secure process.
  Losing the plugin key can make stored connector credentials unusable.
- Use matching PostgreSQL tools. The utility buffers the archive in memory and
  limits the dump to 512 MiB. Check disk and RAM before relying on this path.
  PostgreSQL roles, ACLs, application files, external artifacts and provider
  records need separate backups. Restore only trusted archives.
- Practice `verify <id>` and `drill <id>` on an isolated copy. The drill drops
  its temporary database after checking counts. The procedure below keeps a
  review copy available when the original database is unavailable.

If a pilot requires at most 15 minutes of lost work, design and test a
backup or WAL archiving schedule that actually achieves it. One daily dump
can lose nearly a day. Monitor the latest *recoverable* point and keep
enough history to detect corruption.

## Recover without the old catalog

1. Provision an isolated recovery installation with a matching PostgreSQL
   major version and client utilities. Use a dedicated maintenance role with
   `CREATEDB`. Point `DATABASE_URL` at its `/postgres` administration database.
   Never use the production app connection or put credentials in command history.
2. Set `ENTERPRISE_ISOLATED_DB=true`. Load `ENTERPRISE_BACKUP_KEY` from the
   secret store. Set `ENTERPRISE_BACKUP_DIR` to the absolute path of a private
   directory (0700) containing the original encrypted file. Set
   `ENTERPRISE_PG_BIN` to the matching client directory.
3. Set `ENTERPRISE_RECOVERY_SOURCE` to the **original database name** and
   `ENTERPRISE_RECOVERY_SHA256` to the independently recorded lowercase digest.
   Set `SNAPSHOT_ID` to the original UUID. From the repository root run

   ```sh
   node services/enterprise/backup.mjs recover-offline "$SNAPSHOT_ID"
   ```

4. Check for `REVIEW_ONLY`, the expected snapshot ID and a new database named
   `lukas_recovery_…`. A digest mismatch, failed decryption or rejected archive
   stops recovery. Preserve the original and investigate. The command creates
   a random database, revokes public access, restores in a single transaction,
   adds an application hold and makes new sessions read-only by default.
   No existing database is replaced. A crash may leave an incomplete copy.
   Treat every copy without a successful final report as incomplete.

## Before any cutover

Keep the source archive immutable. Preserve the held copy for comparison.
The server refuses to boot on a database with `public.enterprise_recovery_hold`.
A PostgreSQL administrator can change session defaults. The read-only default
and startup check supplement independent network isolation and access controls.

- Compare table counts, sequence positions, employee roles, revoked and
  expired accounts, document grants and workflow membership. Review changes
  since the snapshot with the responsible people. Invalidate old sessions,
  pending login flows, trial keys and stale connector grants.
- Match action intents, attempt IDs, provider references, receipts, pending
  approvals, queues and uncertain outcomes against external records.
  A payment, message or task may have completed **after** the snapshot.
  Never replay an unconfirmed action. Retire queued work and stale approvals
  before enabling workers. Recreate only independently confirmed missing work.
- Prepare a separate cutover copy under change control. Restore least-privilege
  database roles and ACLs. Verify application, model, email and delivery
  settings with outbound traffic blocked. Validate the emergency stop,
  access restrictions and costs. [Rehearse the rollback](ROLLBACK.md)
  before opening traffic.
  Keep the original instance fenced throughout. The utility cannot release
  this hold, promote a copy or perform that reconciliation for the operator.

## Reproduce the isolated test

Use an empty local test cluster accessible through `ADMIN_DATABASE_URL` on
loopback with the `/postgres` database. Optionally point `RECOVERY_ADMIN_URL`
at a second local cluster on a different port. Set `ENTERPRISE_PG_BIN` as
above. The test only uses fake accounts, credentials and connector responses.

```sh
node services/enterprise/build.mjs
node services/enterprise/backup.test.mjs
node artifacts/api-server/bench/regression/archive-recovery.mjs --expanded
```

The [fixture](../../artifacts/api-server/bench/regression/archive-recovery.mjs)
boots the actual application on a disposable database, saves an encrypted
archive, inserts a later event and drops the source database before recovery.
It rejects missing or mismatched metadata, verifies every business table and
sequence against the pre-backup state, checks four action records and two
unfinished flows, and verifies that two application starts remain blocked.
The post-snapshot event must be absent. Backup catalog rows and the recovery
marker are excluded from the business comparison.

The timing covers a local restoration to a verified review copy. It excludes
provisioning infrastructure, acquiring keys, network transfer, human review
and cutover. It cannot certify production recovery time or data loss.

## Source loss across clean installations

After building Enterprise, run the following as a non-root user on Linux with
PostgreSQL 16 or 17 client and server binaries on the same major version.
The harness generates its own loopback databases and random test credentials.
It ignores existing application URLs. Set `ENTERPRISE_PG_BIN` to the directory
containing initdb and pg_ctl when pg_config points elsewhere.

```sh
node services/enterprise/build.mjs
bash artifacts/api-server/bench/regression/fresh-recovery.sh
```

The first disposable cluster is shut down and removed before the second is
initialized. The second server must report a different system identifier.
The test refuses a damaged transfer before restore. Personal uses a synthetic
pg_dump, checks all public tables and sequences, and verifies the stop switch,
zero budget, spent approval, open delivery, unresolved action and source mark.
Before accepting the Personal copy, the verifier compares the audit chain
against a separate position and digest from the source. It must also reject
a wrong digest. After the read-only checks, the test removes the final event
in the disposable fixture and requires verification to fail. Never perform
that negative test on a real backup or production database. The separate
job output and dump use the same CI provider. Production needs an
[independently retained checkpoint](../SECURITY-MODEL.md#retaining-a-checkpoint-on-an-independent-host)
corresponding to the snapshot. A newer checkpoint can reveal lost work
when verifying an older backup. Investigate before allowing traffic.

Enterprise restores its encrypted archive through recover-offline. It must
stay read-only and refuse two starts. The original single-cluster test still
works. Pass `--require-distinct` to archive-recovery.mjs when supplying two
clusters manually. It requires permission to read pg_control_system().

The Isolated recovery workflow uses separate standard Linux runners for
production of the synthetic dataset and verification. It checks a digest
passed separately from the one-day artifact. This fixture includes a dummy
key and a plaintext Personal dump. Never put real data in it or run the
verification phase on third-party files. A database dump can execute SQL.
This tests recovery to inspection only. It excludes external volume contents,
independent key escrow, live provider reconciliation and traffic cutover.

## Independent inspection of a held copy

Before an authorized drill, agree on the maximum snapshot age and time to
inspection. Record a private baseline from the same consistent backup point
with writes quiesced. Save a JSON object containing snapshot (UUID), users,
documents and events (integer row totals), snapshotAt and startedAt (UTC
ISO timestamps including milliseconds, ending in Z). Keep this separately
from the archive and the restore receipt. Missing baseline means hold.
Use synthetic records for rehearsal. A real copy needs operator approval,
an isolated host with outbound delivery blocked and an approved deletion date.

Save the JSON output from recover-offline in a private file. From a separate
clean process without app credentials or DATABASE_URL, set RECOVERY_REVIEW_URL
to the numeric loopback PostgreSQL URL of that exact quarantined copy, with
a dedicated read-only role that can inspect the four relevant tables. Use
the postgresql scheme without query parameters. Run from the repository root

    node services/enterprise/recovery-review.mjs receipt.json baseline.json

The summary omits names, identifiers and counts. Keep it with the sign-off,
archive digest and reviewer notes. It measures elapsed time through inspection,
not service restoration or actual data loss. Compare with the agreed objectives.
Complete the access, action and rollback review above before any cutover.
No copy is promoted, released or removed by this reader.
