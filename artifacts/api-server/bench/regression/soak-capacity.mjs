// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// An admission check for the four local Enterprise fixtures. The database
// owner still needs a dedicated test cluster. This cannot reserve connections
// against uncoordinated clients.
import assert from "node:assert/strict";
import pg from "pg";
import { privateUrl } from "./postgres.mjs";

export function requireSlots({ free, allowed, unrestricted, personal }) {
  // 4 pools of 8, 4 schema connections, 6 database fixtures, a role owner,
  // and 2 intentional cross-installation checks. Leave three spare slots.
  assert(Number.isSafeInteger(free) && free >= 48,
    "The endurance check requires 48 free non-reserved PostgreSQL connection slots");
  assert(allowed === true && (unrestricted === true || personal === -1 ||
    (Number.isSafeInteger(personal) && personal >= 26)),
    "Insufficient disposable database role privileges or connections");
}

export async function withCapacity(work, onLost = () => {}) {
  const connectionString = privateUrl(process.env.ADMIN_DATABASE_URL, true).href;
  const control = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  let lost = false;
  control.on("error", () => {
    lost = true;
    onLost(new Error("Lost the database admission lock"));
  });
  try {
    await control.connect();
    const lock = await control.query("SELECT pg_try_advisory_lock(1213550923, 312044) AS held");
    assert(lock.rows[0].held === true, "Another endurance check is using this test cluster");
    const { rows } = await control.query(`
      SELECT current_setting('max_connections')::int
             - current_setting('superuser_reserved_connections')::int
             - coalesce(current_setting('reserved_connections',true)::int,0)
             - (SELECT count(*)::int FROM pg_stat_activity WHERE backend_type='client backend') AS free,
             rolsuper OR (rolcreaterole AND rolcreatedb) AS allowed, rolsuper AS unrestricted,
             CASE WHEN rolconnlimit = -1 THEN -1
                  ELSE greatest(0, rolconnlimit - (SELECT count(*)::int FROM pg_stat_activity
                        WHERE backend_type='client backend' AND usesysid=pg_roles.oid)) END AS personal
        FROM pg_roles WHERE rolname=current_user`);
    requireSlots(rows[0]);
    await work(async () => {
      assert(!lost, "Lost the database admission lock");
      await control.query("SELECT 1");
    });
  } finally { await control.end(); }
}
