// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { readLocalizedSource } from "./localized-source.mjs";
/*
 * Target balance: effort per target is measured, the benefit is an indication – and both arrive at
 * Lukas (tool answer and autonomy briefing).
 */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const lies = (p) => readLocalizedSource(join(process.cwd(), p));
const dir = mkdtempSync(join(process.cwd(), ".ziel-bilanz-check-"));
try {
  const out = join(dir, "z.mjs");
  await build({
    stdin: { contents: `export { bilanzAus, bilanzZeile } from "./src/lib/goal-summary.ts";`, resolveDir: process.cwd(), loader: "ts" },
    outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent",
    plugins: [{ name: "stub", setup(b) {
      b.onResolve({ filter: /^@workspace\/db$|usage-job$|\/logger$|^drizzle-orm$/ }, (a) => ({ path: a.path, namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const db={}, zielArbeitTable={}, verbrauchAufrufe={}, verbrauchAbnahmen={}, eq=()=>0, inArray=()=>0, sql=()=>0, aktuellerAuftragId=()=>undefined, logger={warn(){}};", loader: "js" }));
    } }],
  });
  const z = await import(out);
  const b = z.bilanzAus(3, { aufrufe: "12", eingabe: "40000", cacheLesen: "1960000", ausgabe: "8000", dauerMs: "185000" }, ["erfolgreich", "fehlgeschlagen", "erfolgreich"]);
  assert.deepEqual(b, { arbeitsgaenge: 3, aufrufe: 12, eingabe: 40000, cacheLesen: 1960000, ausgabe: 8000, modellSekunden: 185, abnahmenBestanden: 2, abnahmenAbgelehnt: 1 });
  const line = z.bilanzZeile(b, new Date("2026-12-01T00:00:00Z"), new Date("2026-12-11T00:00:00Z"));
  assert.match(line, /^Aufwand \(gemessen\): 3 Arbeitsgänge · 12 Modellaufrufe · 2\.0 Mio\. Tokens rein \(davon 2\.0 Mio\. Cache\), 8 Tsd\. raus · 3 min Modellzeit · seit 10 Tagen · Abnahmen: 2 bestanden, 1 abgelehnt$/);
  assert.equal(z.bilanzZeile(z.bilanzAus(0, undefined, [])), "Aufwand: noch nichts gemessen");
  assert.equal(z.bilanzAus(1, { aufrufe: null, eingabe: "x" }, []).eingabe, 0, "broken values give 0, no NaN");

  const tools = lies("src/lib/lukas-tools.ts");
  assert.match(tools, /recordGoalWork\(row\.id\)/, "create_goal assigns the operation");
  assert.match(tools, /recordGoalWork\(id\)/, "update_goal assigns the operation");
  assert.match(tools, /Nutzen: \$\{use\}/, "Benefits are stored at the end");
  assert.match(lies("src/lib/lukas-tool-catalog.ts"), /nutzen: \{ type: "string"/, "update_goal knows how to use the field");
  const auto = lies("src/lib/autonomy.ts");
  assert.match(auto, /goalSummaries\(goals\.map/, "Autonomy briefing shows the effort for each goal");
  assert.match(auto, /aufgeben \(abandoned, mit nutzen/, "Briefing erlaubt ehrliches Aufgeben");
  const self = lies("src/lib/backup.ts");
  assert.ok((self.match(/"lukas_ziel_arbeit"/g) ?? []).length >= 2, "Export and resetting know lukas_ziel_arbeit");
  console.log("Check-goal balance sheet: OK");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
