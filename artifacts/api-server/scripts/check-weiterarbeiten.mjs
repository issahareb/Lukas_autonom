// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Nicht mittendrin aufhoeren: welche Endantworten einen zweiten Anlauf im
 * selben Zug ausloesen (lib/weiterarbeiten.ts) — und welche nicht.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".weiter-check-"));
await build({ entryPoints: ["src/lib/weiterarbeiten.ts"], outfile: join(dir, "w.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent" });
const m = await import(pathToFileURL(join(dir, "w.mjs")));
rmSync(dir, { recursive: true, force: true });

const unfertig = [
  "Ich hab die Ursache noch nicht gefunden. Ich sollte jetzt die Laufzeit bzw. den Gesprächs-Context prüfen.",
  "Ja. Ich hab mir als Ziel gesetzt, herauszufinden, ob ich den aktiven Modellnamen auslesen kann.",
  "Als Nächstes prüfe ich die Logs.",
  "Soll ich weitermachen?",
  "Im Moment kann ich das konkrete Modell nicht verlässlich feststellen.",
  "Ich melde mich gleich mit dem Ergebnis.",
];
const fertig = [
  "Erledigt: Die Mail an Anna ist raus (Werkzeugbeleg liegt vor).",
  "Ich laufe auf openai:gpt-6.3-terra, automatisch gewählt.",
  "Hier sind drei Optionen. Welche willst du?",
  "",
];
for (const t of unfertig) assert.equal(m.wirktUnfertig(t), true, `unfertig: ${t}`);
for (const t of fertig) assert.equal(m.wirktUnfertig(t), false, `fertig: ${t}`);
assert.equal(m.MAX_WEITER_HINWEISE, 2, "begrenzt, damit es kein Kreisen wird");
assert.match(m.WEITER_HINWEIS, /frage_betreiber/);
assert.doesNotMatch(m.WEITER_HINWEIS, /\{\{/);
console.log(`OK — Weiterarbeiten: ${unfertig.length} unfertige Antworten erkannt, ${fertig.length} fertige nicht, höchstens zwei Anläufe.`);
