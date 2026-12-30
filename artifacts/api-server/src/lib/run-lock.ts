// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * A barrier that prevents the same background run from running twice at the same time. Since the
 * fixed lap number is gone, a train can work up to 25 minutes (LUKAS_TURN_MAX_MINUTEN) – and the
 * clock runs only from the first model call, not from the beginning of the cycle. If the bar is
 * tight, a run that is razed into a slow response overtakes its own cycle, and then two runs work on
 * the same goals, open two episodes, use up double tokens and rewrite each other's progress. The
 * distance is currently wide enough that it does not follow from the bar alone
 * (LUKAS_AUTONOMY_INTERVAL_MIN). This does not devalue the lock: the bar is a setting, and the two
 * cases below do not cling to it at all. A `let runs = false` covers the most common case and does
 * not exactly the one that hurts: during a deployment, two instances run for a short time (the old
 * one is still running, the new one is already starting), and each one has its own flag. Same thing,
 * if someone sets the instance number to two, why not a target in a table, because it stays. If the
 * process is shot down in the middle of the run — Railway is exactly what happens with every
 * deployment — it says "runs" in the table and nobody roams it away; then autonomy never starts
 * again, silently. An advisory lock is attached to the database link: the process is closed, the
 * connection is closed, and Postgres releases the lock on its own. From the common pool, this would
 * be one less connection for operators chat — four such runs, and the pool is half blocked, while
 * nothing works in the dashboard.
 */
import pg from "pg";
import { logger } from "./logger";

/*
 * Fixed numbers instead of names: Advisory locks only know numbers. They're arbitrary, but they have
 * to stay stable across deployments — two versions with different numbers wouldn't see each other.
 */
export const LOCK = {
  autonomie: 815_001,
  moltbook: 815_002,
  konsolidierung: 815_003,
  selbstheilung: 815_004,
  dauerauftrag: 815_005,
  zielarbeit: 815_006,
} as const;

export type LockName = keyof typeof LOCK;

/**
 * Do work when the lock is free. If the process is already running elsewhere, NOTHING happens and it
 * comes back zero — the omitted bar is not an error, but the purpose. If the database is not
 * reachable, it is also omitted. A background run that starts without a database could neither read
 * targets nor drop its result; sending it out anyway would mean issuing tokens for an outcome that
 * doesn’t arrive anywhere.
 */
/*
 * A lock in the process: on PGlite (lib/db/pglite.mjs) all connections share one session, where the
 * Advisory Lock would pass the same run in the same process a second time.
 */
const runningLock = new Set<LockName>();

export async function withLock<T>(name: LockName, work: () => Promise<T>): Promise<T | null> {
  if (runningLock.has(name)) {
    logger.info({ sperre: name }, "Already running — this beat is omitted");
    return null;
  }
  runningLock.add(name);
  try { return await withDbLock(name, work); } finally { runningLock.delete(name); }
}

async function withDbLock<T>(name: LockName, work: () => Promise<T>): Promise<T | null> {
  const key = LOCK[name];
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 10_000,
    // Without this, the connection runs in a silent timeout for some providers and the lock would be
    // gone while the run continues.
    keepAlive: true,
  });

  try {
    await client.connect();
  } catch (err) {
    logger.warn({ err, sperre: name }, "Lock: no database connection — Run left out");
    await client.end().catch(() => {});
    return null;
  }

  let held = false;
  try {
    const { rows } = await client.query<{ ok: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS ok",
      [key],
    );
    held = rows[0]?.ok === true;
    if (!held) {
      logger.info({ sperre: name }, "Already running — this beat is omitted");
      return null;
    }
    return await work();
  } finally {
    if (held) {
      await client.query("SELECT pg_advisory_unlock($1)", [key]).catch(() => {});
    }
    // Even if the unlocking fails: with the connection, the lock fails.
    await client.end().catch(() => {});
  }
}

// Preserve the existing module API for consumers.
export { LOCK as SPERREN };
export type { LockName as SperrName };
export { withLock as mitSperre };
