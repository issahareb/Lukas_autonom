// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Baut Lukas' Coding-Agenten als eine Datei: bench/swe/dist/lukas-coder.mjs.
 * Die Datenbank wird durch eine Attrappe ersetzt — im Benchmark gibt es keine,
 * und der Verbrauch wird pro Lauf in result.json ausgegeben statt gespeichert.
 */
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const hier = dirname(fileURLToPath(import.meta.url));
const root = join(hier, "../..");
mkdirSync(join(hier, "dist"), { recursive: true });
const attrappe = join(hier, "dist", "db-attrappe.mjs");
writeFileSync(attrappe, `
const leer = { query: async () => ({ rows: [], rowCount: 0 }), connect: async () => ({ query: async () => ({ rows: [], rowCount: 0 }), release() {} }), on() {}, end: async () => {} };
export const pool = leer;
const kette = new Proxy(function () {}, { get: (_t, k) => k === "then" ? undefined : kette, apply: () => kette });
export const db = kette;
export default {};
` + ["memoriesTable","goalsTable","diaryTable","approvals","episodesTable","claimsTable","tageskostenTable","messages","conversations"].map(n => `export const ${n} = {};`).join("\n"));
const logger = join(hier, "dist", "logger-attrappe.mjs");
writeFileSync(logger, `
const aus = (stufe) => (...a) => { if (process.env.LUKAS_CODER_LOG) process.stderr.write(stufe + " " + a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ") + "\\n"); };
export const logger = { info: aus("INFO"), warn: aus("WARN"), error: aus("ERROR"), debug: () => {}, child() { return logger; } };
export default logger;
`);
await build({
  entryPoints: [join(root, "src/bench/swe-coder.ts")],
  outfile: join(hier, "dist", "lukas-coder.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node20",
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  plugins: [{ name: "db", setup(b) { b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: attrappe })); b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: logger })); } }],
  logLevel: "warning",
});
console.log("gebaut:", join(hier, "dist", "lukas-coder.mjs"));
