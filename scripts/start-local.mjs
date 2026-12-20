// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * `npm run start:local` — launch Lukas without its own database server. If DATABASE_URL is set,
 * nothing changes: Install scheme, start server, like `start:deploy`. If it is missing, PGlite (real
 * Postgres as WebAssembly, lib/db/pglite.mjs) starts with a data folder on the disk, and Lukas runs
 * against it — the same deployment path, the same code. One process: LUKAS_ROLLE (web/worker) makes
 * no sense with PGlite and is ignored; for several instances, real Postgres is needed.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
let pglite = null;

// Directly with node instead of via npm: a SIGINT/SIGTERM arrives at the server (npm and sh do not
// reliably pass it on).
const run = (script, directory) => new Promise((ok) => {
  const kind = spawn(process.execPath, ["--enable-source-maps", script], { cwd: join(ROOT, directory), env, stdio: "inherit" });
  const next = (sig) => kind.kill(sig);
  process.on("SIGINT", next);
  process.on("SIGTERM", next);
  kind.on("exit", (code, signal) => {
    process.off("SIGINT", next);
    process.off("SIGTERM", next);
    ok(code ?? (signal ? 1 : 0));
  });
});

const end = async (code) => {
  if (pglite) await pglite.stop();
  process.exit(code);
};

if (!existsSync(join(ROOT, "artifacts/api-server/dist/index.mjs"))) {
  console.error("Lukas ist noch nicht gebaut. Bitte zuerst: npm run build");
  process.exit(1);
}

if (!env.DATABASE_URL) {
  const { startePglite: startPglite } = await import("../lib/db/pglite.mjs");
  const directory = resolve(env.LUKAS_DATENORDNER || join(ROOT, ".lukas-daten", "postgres"));
  process.umask(0o077);
  env.LUKAS_HOST_APPROVAL ||= "true";
  env.PORT ||= "5000";
  env.NODE_ENV = "production";
  env.LUKAS_DATEN_DIR ||= directory + ".zugang";
  pglite = await startPglite({ ordner: directory });
  env.DATABASE_URL = pglite.url;
  env.LUKAS_DATENBANK = "pglite";
  if (env.LUKAS_ROLLE) {
    console.warn(`LUKAS_ROLLE=${env.LUKAS_ROLLE} wird mit PGlite ignoriert: ein Prozess macht alles.`);
    delete env.LUKAS_ROLLE;
  }
  console.log(`Datenbank: PGlite in ${directory} (kein eigener Server nötig)`);
} else {
  console.log("Datenbank: DATABASE_URL");
}

const schema = await run("./deploy.mjs", "lib/db");
if (schema !== 0) {
  console.error("Schema konnte nicht eingespielt werden — Lukas startet nicht.");
  await end(schema);
}
await end(await run("./dist/index.mjs", "artifacts/api-server"));
