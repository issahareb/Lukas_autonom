// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isolate } from "./local-only.mjs";

const marker = "synthetic-fixed-private-data";
if (!process.argv[2]) {
  const child = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "worker"], {
    encoding: "utf8",
    timeout: 15_000,
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, TSX_DISABLE_CACHE: "1" },
  });
  assert.equal(child.status, 0, "offline logging child failed");
  const logs = child.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  // Do not echo captured input even on a failed assertion.
  const exposed = logs.flatMap((row, i) => {
    const encoded = JSON.stringify(row);
    return encoded.includes(marker) ||
      /"(?:secretKey|connectionParameters|stack|detail|sql|query|parameters)"\s*:/.test(encoded)
      ? [i + 1]
      : [];
  });
  assert.deepEqual(exposed, [], "sensitive fields survived serialization at these event positions");
  assert.equal(logs.length, 20);
  assert.equal(logs[0].err.code, "57P01");
  assert.equal(logs[0].msg, "Database connection closed");
  assert.equal(logs[1].err.code, "23505");
  assert.equal(logs[2].err.code, "57P01");
  assert.equal(logs[3].err.code, "57P01");
  assert.equal(logs[4].error.code, "ECONNRESET");
  assert.equal(logs[5].err.status, 429);
  assert.equal(logs[6].cause.code, "23505");
  assert.equal(logs[7].err.code, "57P01");
  assert.equal(logs[7].service, "worker");
  assert.equal(logs[8].err.code, "57P01");
  assert.equal(logs[9].event, "alarm-check");
  assert.equal(logs[10].msg, "Ordinary progress");
  assert.equal(logs[10].n, 42);
  assert.equal(logs[11].msg, "Request completed");
  assert.equal(logs[11].req.method, "GET");
  assert.equal(logs[12].err.code, undefined);
  assert.equal(logs[13].err.code, "57P01");
  assert.equal(logs[14].cause.code, "57P01");
  assert.equal(logs[15].err.code, "42P01");
  assert.equal(logs[16].err.type, "TypeError");
  assert.equal(logs[19].error, false);
  assert.equal(logs[19].err, null);
  console.log("PASS structured log privacy, 20 events, operational codes and context retained");
} else {
  isolate();
  process.env.NODE_ENV = "production";
  const { logger } = await import("../../src/lib/logger.ts");
  const { default: pino } = await import("pino");
  const pg = Object.assign(new Error(marker), {
    code: "57P01",
    severity: "FATAL",
    detail: marker,
    parameters: [marker],
    query: marker,
    client: {
      connectionParameters: { host: marker, user: marker, database: marker },
      secretKey: 12345,
      processID: 42,
    },
  });
  const conflict = Object.assign(new Error(marker), { code: "23505", detail: marker });
  logger.warn({ err: pg }, "Database connection closed");
  logger.error({ err: new Error(marker, { cause: conflict }) }, "Write failed");
  logger.error(pg);
  logger.error({ err: pg });
  logger.error(
    { error: Object.assign(new Error(marker), { code: "ECONNRESET", connection: marker }) },
    "Lost connection",
  );
  logger.warn(
    { err: { message: marker, status: 429, config: { headers: { Authorization: marker } } } },
    "Provider error",
  );
  logger.error({ cause: conflict }, "Conflict");
  const scoped = logger.child({ service: "worker" });
  scoped.error({ err: pg }, "Worker stopped");
  const http = logger.child({ service: "http" }, { serializers: { err: pino.stdSerializers.err } });
  http.error({ err: pg }, "HTTP failure");
  logger.error({ event: "alarm-check", err: marker }, "Alert failed");
  logger.info({ n: 42 }, "Ordinary progress");
  logger.info(
    {
      req: { method: "GET", headers: { authorization: marker, cookie: marker } },
      res: { headers: { "set-cookie": marker } },
    },
    "Request completed",
  );
  logger.error(
    { err: { name: marker, code: marker, message: marker, toJSON: () => ({ private: marker }) } },
    "Unexpected status",
  );
  logger.child({ err: pg, worker: "test" }).warn("Connection stopped");
  logger.child({ cause: pg }).error("Connection stopped");
  logger.error(
    {
      err: {
        get message() {
          throw Error(marker);
        },
        code: "42P01",
      },
    },
    "Migration failed",
  );
  logger.error({ err: Object.assign(new TypeError(marker), { code: marker }) }, "Invalid input");
  logger.error(
    { err: new Error(marker), cause: new Error(marker), error: new Error(marker) },
    "Grouped failure",
  );
  logger.warn("Remote operation %o", pg);
  logger.warn({ err: null, error: false }, "Normal");
  assert.equal(pg.message, marker);
  assert.equal(pg.client.secretKey, 12345);
  assert.equal(conflict.detail, marker);
}
