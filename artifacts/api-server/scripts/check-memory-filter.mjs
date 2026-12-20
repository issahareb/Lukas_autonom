// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check what comes into your mind and what doesn't. Cause: the dashboard said "Anna: ?" as a
 * reminder. A question mark doesn't help with any searches and pushes real memories off the list.
 * The more important part of this exam is the other way: short alone must not be a reason to throw
 * something away. "merge", "no" or a phone number are short and yet crucial.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".memory-check-"));
const out = join(dir, "mem.mjs");

// Database and logger are not needed here — it checks the pure decision of what is worth
// remembering.
const mock = join(dir, "attrappe.mjs");
writeFileSync(
  mock,
  "export const db = { insert: () => ({ values: async () => {} }) };\n" +
    "export const memoriesTable = {};\n" +
    "export const logger = { warn() {}, info() {}, error() {} };\n",
);

// Intercept the logger too: otherwise, check pino and worker threads in just to test a regex.
// `alias` can't do relative paths, hence a small plugin.
const mocksPlugin = {
  name: "attrappen",
  setup(build) {
    build.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock }));
  },
};

await build({
  entryPoints: ["src/lib/conversation-memory.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock },
  plugins: [mocksPlugin],
  logLevel: "silent",
});

const { istErinnerungswert: isMemorability } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

// Throw away: wears no statement without reference.
const outValue = [
  "?",
  "??",
  "!",
  "...",
  "ok",
  "Okay",
  "hmm",
  "jo",
  "danke",
  "Danke!",
  "passt",
  "alles klar",
  "hi",
  "Moin",
  "gute nacht",
  "👍",
  "😂😂",
  "   ",
];

// Keep: short, but in content.
const drin = [
  "Merge",
  "Nein.",
  "Nein, mach das anders",
  "+4915100000042",
  "Seedance 2.5",
  "Push auf main",
  "Kein Branch mehr",
  "Lukas soll Subagenten haben",
  "Ja, aber erst nach dem Deploy",
  "Prüfe die Änderungen von ChatGPT",
  "Er antwortet nicht. Das passiert sporadisch",
];

let errorValue = 0;
for (const t of outValue) {
  if (isMemorability(t)) {
    console.error(`FEHLER: "${t}" sollte NICHT gemerkt werden`);
    errorValue++;
  }
}
for (const t of drin) {
  if (!isMemorability(t)) {
    console.error(`FEHLER: "${t}" MUSS gemerkt werden`);
    errorValue++;
  }
}

if (errorValue > 0) process.exit(1);
console.log(`OK — Gedächtnis-Filter: ${outValue.length + drin.length} Fälle korrekt.`);
