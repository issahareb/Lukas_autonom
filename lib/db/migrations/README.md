# Database migrations

Use `npm run db:deploy` from the repository root with `DATABASE_URL` for the
intended PostgreSQL installation. The deployment startup runs this command
before the API. A failed schema step leaves the API stopped. Back up the
database before an upgrade and use an isolated copy for rehearsals.

| Command | Purpose |
| --- | --- |
| `npm run db:generate` | Generate a candidate migration from schema changes. Review its SQL and journal entry before committing. |
| `npm run db:migrate` | Apply numbered migrations without adopting an untracked schema. |
| `npm run db:deploy` | Apply migrations and recognize compatible early installations created by schema push. |
| `npm run db:push` | Developer schema synchronization. Restrict it to a disposable database. It bypasses the migration history. |

## Starting multiple instances

[deploy.mjs](../deploy.mjs) uses Drizzle's migration file reader and a single
PostgreSQL connection. The runner acquires a transaction-level advisory
lock before creating or reading the journal. Under `READ COMMITTED`, the
next starter sees the committed rows from the previous starter. The
60-second timeout applies to acquisition of the startup lock. The DDL,
legacy adoption and journal inserts commit together. Losing a worker
before commit rolls back that transaction. A lost acknowledgement after
commit is safe to reconcile on the next start.

Both migration commands use this path. Stop old workers before the first
upgrade. A separate raw CLI, older startup script, schema push or manual SQL
session does not share the lock. A PostgreSQL migration must be safe inside
a transaction. Do not edit SQL that has already shipped.

The installation expects its own `drizzle.__drizzle_migrations` journal.
It stores each SQL file's SHA-256 digest and ordered timestamp. The runner
checks that the recorded migrations form a matching prefix of the release.
A changed digest, a gap or an unknown newer version stops setup. Inspect
the history on an isolated copy and recover the matching release before
trying again. Never erase the journal or invent a row to clear this check.

Before migration `0032`, Git could check out old SQL files with LF or CRLF.
The runner also recognizes the digest for those two line endings on those
legacy files. New migrations use LF. Identical historical duplicate entries
remain visible with a warning and count once for upgrade decisions. The
[rollback rehearsal](../../../docs/engineering/ROLLBACK.md) still checks exact
history, which can require a separate operator review of legacy records.

## Adopting older installations

A database created by `db:push` may contain tables with no journal. The
first migration contains unconditional `CREATE TABLE` statements and would
fail if run directly against those tables.

When the journal is empty, the deployment checks the initial migrations in
order against public tables named `lukas_*`, `trades` or `bankroll_history`
and the columns added by unconditional `ADD COLUMN` statements.

- If none of a migration's tracked objects exist, normal migration starts
  at that file. A file without tracked objects also ends adoption.
- If all tracked objects exist, the runner records that prefix entry.
- If only some exist, startup stops. Even the preceding adoption records
  are rolled back. Inspect the reported missing objects on a private copy.

Object names alone cannot attest to every constraint, type or data
transformation. Check the original release, database backup and effective
schema during an adoption. New installations simply run the full sequence.

## Tests

Set `ADMIN_DATABASE_URL` to the `postgres` database of a dedicated local
PostgreSQL 16 cluster with database creation rights. Each check creates
its own random test database. Keep deployment credentials out of this shell.

```sh
node --test lib/db/disposable.test.mjs
node lib/db/check-migrations.mjs
node lib/db/parallel-deploy.test.mjs
```

The suite compares fresh, adopted and partially upgraded schemas with
a separate Drizzle push, verifies migration history and token accounting,
and exercises simultaneous starts, failed journal writes, legacy line
endings, partial adoption and preservation of unrelated tables. Use real
PostgreSQL for concurrent sessions. Embedded PGlite is a single-session
alternative for local use.
