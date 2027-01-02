// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Optional isolated entry point, never imported from the public cloud app.
import { createHash } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createPlanBroker } from "./plan-broker";
import { planSettings } from "./plan-provider";
import { responsesVendor, type ApprovedGrantSource } from "./plan-responses-vendor";

/** Install only the reviewed, bundled grant integration in the read-only
 * service image. The operator cannot supply a path, URL or bearer token. */
export async function verifiedGrantFile(hash: string) {
  const file = new URL("./approved-plan-grants.mjs", import.meta.url);
  if (!/^[0-9a-f]{64}$/.test(hash) || !(await lstat(file)).isFile() ||
      createHash("sha256").update(await readFile(file)).digest("hex") !== hash) throw Error("broker_unavailable");
  return file;
}

async function installedSource(hash: string): Promise<ApprovedGrantSource> {
  const file = await verifiedGrantFile(hash);
  const { createApprovedGrantSource } = await import(file.href);
  if (typeof createApprovedGrantSource !== "function") throw Error("broker_unavailable");
  return createApprovedGrantSource();
}

export async function startPlanBroker(env: NodeJS.ProcessEnv = process.env) {
  if (env.LUKAS_BROKER_PLAN_ENABLED !== "on") return;
  const url = env.LUKAS_BROKER_PLAN_DATABASE_URL, port = Number(env.LUKAS_BROKER_PLAN_PORT);
  if (!planSettings(env, "broker") || !url || !/^postgres(?:ql)?:\/\//.test(url) ||
      !Number.isInteger(port) || port < 1 || port > 65535) throw Error("broker_unavailable");
  const source = await installedSource(env.LUKAS_BROKER_PLAN_MODULE_SHA256 ?? "");
  const vendor = responsesVendor(source);
  const pool = new pg.Pool({ connectionString: url, max: 8, connectionTimeoutMillis: 5000,
    statement_timeout: 8000, idleTimeoutMillis: 30000 });
  pool.on("error", () => console.error("Plan broker database unavailable"));
  try {
    const listener = await createPlanBroker(pool, vendor, env);
    if (!listener) throw Error("broker_unavailable");
    const server = createServer({ headersTimeout: 8000, requestTimeout: 60000 }, listener);
    server.setTimeout(130_000);
    await new Promise<void>((ready, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        ready();
      });
    });
    let closing: Promise<void> | undefined;
    return () => closing ??= new Promise<void>(resolve => server.close(() => resolve())).then(() => pool.end());
  } catch {
    await pool.end();
    throw Error("broker_unavailable");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void startPlanBroker().then(close => {
    if (!close) return;
    const shutdown = () => { void close().catch(() => { process.exitCode = 1; }); };
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
  }).catch(() => {
    console.error("Plan broker unavailable");
    process.exitCode = 1;
  });
}
