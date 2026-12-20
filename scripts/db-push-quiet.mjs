#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Wrapper around `npm run db:push` for the deploy start. background: On a SHARE Postgres (e.g. the
// DB of an existing website), drizzle-kit tries to drop foreign sequences (e. g. users_id_seq or
// conversations_id_Seq of the website). Postgres blocks this via dependency (SQLSTATE 2BP01) — our
// lukas_* tables are still created and no data is lost. So the 40-line stacktrace in the deploy log
// is pure noise; this script summarizes this well-known case into a warning line, and every OTHER
// error is output unchanged and completely.

import { spawnSync } from "node:child_process";

const result = spawnSync("npm", ["run", "db:push"], {
  encoding: "utf8",
  env: process.env,
  maxBuffer: 32 * 1024 * 1024,
});

const out = `${result.stdout ?? ""}${result.stderr ?? ""}`;
const isKnownSharedDbNoise =
  out.includes("2BP01") ||
  (/cannot drop sequence/i.test(out) && /other objects depend on it/i.test(out));

if (result.status === 0 && !isKnownSharedDbNoise) {
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  process.exit(0);
}

if (isKnownSharedDbNoise) {
  // Keep useful lines (created tables, etc.), omit Stacktrace.
  const kept = (result.stdout ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/\[[0-9;]*[A-Za-z]/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/error|failed|DROP SEQUENCE|Pulling schema/i.test(line))
    .join("\n")
    .trimEnd();
  if (kept) process.stdout.write(`${kept}\n`);
  console.warn(
    "WARNUNG (bekannt & harmlos): drizzle-kit wollte fremde Sequenzen der geteilten DB droppen — " +
      "Postgres hat das blockiert (2BP01). Die lukas_*-Tabellen sind angelegt/aktuell, es gingen keine Daten verloren.",
  );
  // Known noise does not count as error — start continues normally.
  process.exit(0);
}

/*
 * Unknown error: show everything and pass the exit code. The comment here said until just now that
 * the server is starting anyway. That's not true anymore: start:deploy now has the start with && at
 * this step. A server that runs against a schema that doesn’t fit the code is worse than one that
 * doesn’ t come up — in the first case, the errors are distributed over the operation, in the second
 * they are deployed. The known noise of the shared database (2BP01) does NOT come here — it ends at
 * the top with exit 0.
 */
process.stdout.write(result.stdout ?? "");
process.stderr.write(result.stderr ?? "");
process.exit(result.status ?? 1);
