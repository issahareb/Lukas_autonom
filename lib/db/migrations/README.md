# Migrations

So far, the schema has been running on `db:push` : drizzle compares schema and database and aligns. Conveniently at development — but without history, without back, and without a file that someone reads before.

```bash
npm run db:generate   # Generate numbered SQL files from schema changes
npm run db:migrate    # Apply outstanding migrations in order
```

`migrate` remembers what was already running in `drizzle.__drizzle_migrations`. Checked: on a fresh database, all 26 `lukas_*` tables ( `bench/integration` ) are created.

## The switchover to the existing database

** `0000` must not just run there.** The file contains `CREATE TABLE` without `IF NOT EXISTS` — on a database where everything is already written, it fails. This is reproduced and confirmed: naked `drizzle-kit migrate` against a database built by `push` ends with code 1.

`0000` is therefore **not rewritten** — the file should remain exactly what it does on an empty database. Instead, the existing database is marked as “is already on this stand” once. `npm run db:deploy` (`lib/db/deploy.mjs`) does this by itself, there is no manual step anymore:

| Condition | What happens |
|---|---|
| Journal has lines | already taken over – only migrate |
| Journal empty, own tables available | Enter baseline, then migrate |
| Journal empty, no tables | fresh database – everything is running normally |

**Each migration is marked individually and only if it has been demonstrably completed**: `deploy.mjs` reads from each migration file which tables and columns it creates and checks them in the database. The first entry, which is not completed, it stops - everything from there is normal.

This is more important than it sounds. Packaged marking was the first version and was wrong: a database can be at the level of `0000` while `0001` is pending. Package marked `0001` would be skipped**forever and the missing tables would never come.

If a migration is only *partially*, the step stops. The database is then not on any status that a migration describes — that is manual work to decide, it would be automatically advised.

The entry goes out in a transaction — half a baseline would be worse than none.

### What is tested

`lib/db/check-migrations.mjs` runs in CI against a real Postgres 16 and uses **the same path as the Deploy** (in German)`npm run db:deploy`Not a replica, but a comparison. `drizzle-kit push` from the same scheme — column by column, with type and zeroability:

1. **New installation** on empty database → 260 columns, congruent
2. **Upgrade** of a database built by `push` without journal → adopted, scheme afterwards completely
3. **Second run** → Scheme unchanged (deploys run twice)
4. ** Database on the status of the first migration** → the pending migrations are applied

Counter-test: take `0001` From the journal, the test turns red and names the missing columns individually, and a test that cannot turn red would not be one.

Additionally, manually re-enacted: a **part-state** (one of three tables of a migration is present) — where `db:deploy` cancels with a reason instead of guessing, and without `DATABASE_URL` it ends with code 1, so the server does not start.

`start:deploy` calls `db:deploy` instead of `db:push`. The property of the previous one remains: if the schema step fails, the server **does not** starts — otherwise it would run against a schema that does not fit the code, and the errors appeared scattered in the logs instead of during deployment.
