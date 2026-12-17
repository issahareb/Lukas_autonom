// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * `npm run start:lokal` — Lukas ohne eigenen Datenbankserver starten.
 *
 * Ist DATABASE_URL gesetzt, aendert sich nichts: Schema einspielen, Server
 * starten, wie `start:deploy`. Fehlt sie, startet hier PGlite (echtes
 * Postgres als WebAssembly, lib/db/pglite.mjs) mit einem Datenordner auf der
 * Platte, und Lukas laeuft dagegen — derselbe Deploy-Weg, derselbe Code.
 *
 * Datenordner: LUKAS_DATENORDNER, sonst .lukas-daten/postgres im Projekt.
 * Ein Prozess: LUKAS_ROLLE (web/worker) ergibt mit PGlite keinen Sinn und
 * wird ignoriert; fuer mehrere Instanzen braucht es echtes Postgres.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
let pglite = null;

// Direkt mit node statt ueber npm: so kommt ein SIGINT/SIGTERM beim Server
// an (npm und sh reichen es nicht zuverlaessig weiter).
const lauf = (skript, ordner) => new Promise((ok) => {
  const kind = spawn(process.execPath, ["--enable-source-maps", skript], { cwd: join(WURZEL, ordner), env, stdio: "inherit" });
  const weiter = (sig) => kind.kill(sig);
  process.on("SIGINT", weiter);
  process.on("SIGTERM", weiter);
  kind.on("exit", (code, signal) => {
    process.off("SIGINT", weiter);
    process.off("SIGTERM", weiter);
    ok(code ?? (signal ? 1 : 0));
  });
});

const ende = async (code) => {
  if (pglite) await pglite.stop();
  process.exit(code);
};

if (!existsSync(join(WURZEL, "artifacts/api-server/dist/index.mjs"))) {
  console.error("Lukas ist noch nicht gebaut. Bitte zuerst: npm run build");
  process.exit(1);
}

if (!env.DATABASE_URL) {
  const { startePglite } = await import("../lib/db/pglite.mjs");
  const ordner = resolve(env.LUKAS_DATENORDNER || join(WURZEL, ".lukas-daten", "postgres"));
  process.umask(0o077);
  env.LUKAS_HOST_APPROVAL ||= "true";
  env.PORT ||= "5000";
  env.NODE_ENV = "production";
  env.LUKAS_DATEN_DIR ||= ordner + ".zugang";
  pglite = await startePglite({ ordner });
  env.DATABASE_URL = pglite.url;
  env.LUKAS_DATENBANK = "pglite";
  if (env.LUKAS_ROLLE) {
    console.warn(`LUKAS_ROLLE=${env.LUKAS_ROLLE} wird mit PGlite ignoriert: ein Prozess macht alles.`);
    delete env.LUKAS_ROLLE;
  }
  console.log(`Datenbank: PGlite in ${ordner} (kein eigener Server nötig)`);
} else {
  console.log("Datenbank: DATABASE_URL");
}

const schema = await lauf("./deploy.mjs", "lib/db");
if (schema !== 0) {
  console.error("Schema konnte nicht eingespielt werden — Lukas startet nicht.");
  await ende(schema);
}
await ende(await lauf("./dist/index.mjs", "artifacts/api-server"));
