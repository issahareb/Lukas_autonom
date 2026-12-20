// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check to see if Lukas finds his recurring errors — and doesn't eat himself. Reason: his error log
 * has been in the database all along and read from exactly one place — the dashboard. He had no tool
 * for it and he was blind to his own mistakes, and two things must be true, and both are easy to
 * break: 1. Similar messages must become ONE group. "Container lukas-browser-17 missing" and "...-23
 * missing" are the same error, twice. Without that, nothing counts up, and nothing is ever
 * recognized as recurring. 2. A too rough normalization would turn everything into a broth and set
 * the repair chain on the wrong mistake.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".heilung-check-"));
const out = join(dir, "debug.mjs");

const attrappe = join(dir, "attrappe.mjs");
writeFileSync(
  attrappe,
  `globalThis.__zeilen ??= [];
export const debugLogTable = { createdAt: "createdAt" };
export const db = {
  insert: () => ({ values: () => ({ catch: () => {} }) }),
  select: () => ({
    from: () => ({
      where: () => ({ orderBy: () => ({ limit: async () => globalThis.__zeilen }) }),
      orderBy: () => ({ limit: async () => globalThis.__zeilen }),
    }),
  }),
};
export const desc = () => ({});
export const gte = () => ({});
export const logger = { info() {}, warn() {}, error() {} };
`,
);

await build({
  entryPoints: ["src/lib/debug-log.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe }));
      },
    },
  ],
  logLevel: "silent",
});

const { fehlerSignatur, fehlerGruppen } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const gleich = (a, b) => fehlerSignatur("tool:browse_page", a) === fehlerSignatur("tool:browse_page", b);

// The same problem in different forms — must coincide.
pruefe(
  "Different container numbers are the same error",
  gleich(
    'The container name "/lukas-browser-17" is already in use',
    'The container name "/lukas-browser-23" is already in use',
  ),
);
pruefe(
  "Different UUIDs are the same error",
  gleich(
    "Job 3f8a1c22-7b4e-4a11-9f2d-0c1e5a6b7c8d nicht gefunden",
    "Job 991a1c22-7b4e-4a11-9f2d-0c1e5a6b7cff nicht gefunden",
  ),
);
pruefe(
  "Different addresses are the same error",
  gleich("HTTP 403 beim Abruf von https://a.test/x", "HTTP 403 beim Abruf von https://b.test/y"),
);

// Miscellaneous errors must not coincide.
pruefe(
  "Another error text remains its own group",
  !gleich("The container name is already in use", "Executable doesn't exist at chrome-linux"),
);
pruefe(
  "the same text from another area remains separate",
  fehlerSignatur("tool:browse_page", "kaputt") !== fehlerSignatur("chat", "kaputt"),
);

// Group and sort on a real protocol.
const jetzt = new Date();
globalThis.__zeilen = [
  ...Array.from({ length: 5 }, (_, i) => ({
    scope: "tool:browse_page",
    message: `The container name "/lukas-browser-${i}" is already in use`,
    createdAt: jetzt,
  })),
  { scope: "chat", message: "Leere Antwort nach Werkzeugen", createdAt: jetzt },
  { scope: "chat", message: "Leere Antwort nach Werkzeugen", createdAt: jetzt },
  { scope: "selbstheilung", message: "Kette abgestürzt", createdAt: jetzt },
  { scope: "selbstheilung", message: "Kette abgestürzt", createdAt: jetzt },
  { scope: "selbstheilung", message: "Kette abgestürzt", createdAt: jetzt },
  { scope: "attachments", message: "Datei zu groß", createdAt: jetzt },
];

const alle = await fehlerGruppen(24);
pruefe("The most common error is above", alle[0]?.anzahl === 5);
pruefe("and is the container error", alle[0]?.scope === "tool:browse_page");
pruefe("The five container messages are ONE group", alle.filter((g) => g.scope === "tool:browse_page").length === 1);
pruefe("The example text is the real wording", alle[0]?.beispiel.includes("already in use"));

/*
 * The most important case is that self-healing must not pick up on its OWN mistakes, otherwise the
 * next run will examine the mistake that was made in examining it — a loop that feeds itself and
 * costs three model calls each round.
 */
const ohneSelbst = await fehlerGruppen(24, ["selbstheilung"]);
pruefe(
  "Self-healing does not see its own mistakes",
  !ohneSelbst.some((g) => g.scope === "selbstheilung"),
);
pruefe("But all the others continue", ohneSelbst.length === alle.length - 1);

// An empty protocol is not a fault case.
globalThis.__zeilen = [];
pruefe("Empty protocol does not result in groups", (await fehlerGruppen(24)).length === 0);

if (fehler > 0) process.exit(1);
console.log("OK — Self-healing: Same things coincide, different things do not, own mistakes remain outside.");
