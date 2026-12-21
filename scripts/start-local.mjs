// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Start the built Personal API. The English local command always uses
// the embedded database. The original entry point still accepts an
// explicitly configured PostgreSQL connection for existing deployments.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
let database, child, cancelled;

function interrupt(signal) {
  cancelled ??= signal === "SIGINT" ? 130 : 143;
  child?.kill(signal);
}

// Start Node directly so the launcher can forward shutdown requests.
function run(script, folder) {
  if (cancelled) return Promise.resolve(cancelled);
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, ["--enable-source-maps", script], {
      cwd: join(root, folder), env, stdio: "inherit",
    });
    child.once("error", reject);
    child.once("close", code => {
      child = undefined;
      resolve(code ?? cancelled ?? 1);
    });
  });
}

async function start() {
  if (process.argv.includes("--embedded") && env.DATABASE_URL) {
    throw new Error("For a local trial, unset DATABASE_URL in this terminal. No database was opened.");
  }
  if (!existsSync(join(root, "artifacts/api-server/dist/index.mjs"))) {
    throw new Error("Lukas has not been built. Run npm run build first.");
  }
  if (!env.DATABASE_URL) {
    const { startPglite } = await import("../lib/db/pglite.mjs");
    if (env.LUKAS_PGLITE_DIR && env.LUKAS_DATENORDNER &&
        resolve(env.LUKAS_PGLITE_DIR) !== resolve(env.LUKAS_DATENORDNER)) {
      throw new Error("Conflicting LUKAS_PGLITE_DIR and LUKAS_DATENORDNER settings. Choose one database directory.");
    }
    const selected = env.LUKAS_PGLITE_DIR || env.LUKAS_DATENORDNER;
    if (selected && !selected.trim()) throw new Error("Choose a non-empty local database directory.");
    const directory = resolve(selected || join(root, ".lukas-daten", "postgres"));
    process.umask(0o077);
    env.LUKAS_HOST_APPROVAL ||= "true";
    env.PORT ||= "5000";
    env.NODE_ENV = "production";
    // Existing installations keep their password and encrypted secrets.
    env.LUKAS_DATEN_DIR ||= directory + ".zugang";
    if (cancelled) return cancelled;
    database = await startPglite({ directory });
    env.DATABASE_URL = database.url;
    env.LUKAS_DATENBANK = "pglite";
    if (env.LUKAS_ROLLE) {
      console.warn("PGlite uses a single process. Ignoring LUKAS_ROLLE.");
      delete env.LUKAS_ROLLE;
    }
    console.log(`Using the local PGlite database at ${directory}`);
  } else {
    console.log("Using PostgreSQL from DATABASE_URL");
  }

  const status = await run("./deploy.mjs", "lib/db");
  // A migration can exit successfully after SIGTERM. The user still
  // requested shutdown, so do not start a fresh API process.
  if (cancelled) return cancelled;
  if (status !== 0) {
    console.error("Schema migration failed. Lukas did not start.");
    return status;
  }
  return run("./dist/index.mjs", "artifacts/api-server");
}

process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);
try {
  process.exitCode = await start();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Local startup failed.");
  process.exitCode = 1;
} finally {
  await database?.stop();
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
}
