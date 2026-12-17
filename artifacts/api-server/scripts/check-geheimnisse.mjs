// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Geheimnisse beim ersten Start.
 *
 *  - ohne LUKAS_DATEN_DIR wird nichts erzeugt (flüchtiger Container!)
 *  - mit Datenordner: fehlende Werte erzeugt, Datei mit 0600, Werte in env
 *  - zweiter Start liest dieselben Werte (sonst wären KI-Schlüssel verloren)
 *  - gesetzte Umgebungsvariablen gewinnen und landen nicht in der Datei
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const bau = mkdtempSync(join(process.cwd(), ".geheimnis-check-"));
const daten = mkdtempSync(join(tmpdir(), "lukas-daten-"));
let n = 0;
try {
  await build({
    entryPoints: [join(process.cwd(), "src/lib/geheimnisse.ts")],
    bundle: true, platform: "node", format: "esm", outfile: join(bau, "g.mjs"), logLevel: "silent",
  });
  const { ladeOderErzeugeGeheimnisse, GEHEIMNIS_DATEI } = await import(pathToFileURL(join(bau, "g.mjs")).href);

  const ohne = {};
  const s0 = ladeOderErzeugeGeheimnisse(ohne);
  assert.equal(s0.erzeugt.length, 0); assert.equal(ohne.LUKAS_API_TOKEN, undefined); n++;

  const env1 = { LUKAS_DATEN_DIR: join(daten, "neu") };
  const s1 = ladeOderErzeugeGeheimnisse(env1);
  assert.deepEqual(s1.erzeugt.sort(), ["LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL"]); n++;
  assert.ok(env1.LUKAS_API_TOKEN.length >= 40 && env1.LUKAS_TRESOR_SCHLUESSEL.length >= 40); n++;
  assert.notEqual(env1.LUKAS_API_TOKEN, env1.LUKAS_TRESOR_SCHLUESSEL); n++;
  const datei = join(daten, "neu", GEHEIMNIS_DATEI);
  assert.equal(statSync(datei).mode & 0o777, 0o600); n++;

  const env2 = { LUKAS_DATEN_DIR: join(daten, "neu") };
  const s2 = ladeOderErzeugeGeheimnisse(env2);
  assert.equal(s2.erzeugt.length, 0); assert.equal(s2.geladen.length, 2); n++;
  assert.equal(env2.LUKAS_TRESOR_SCHLUESSEL, env1.LUKAS_TRESOR_SCHLUESSEL); n++;

  const env3 = { LUKAS_DATEN_DIR: join(daten, "gesetzt"), LUKAS_API_TOKEN: "vom-betreiber-gesetzt-123" };
  ladeOderErzeugeGeheimnisse(env3);
  assert.equal(env3.LUKAS_API_TOKEN, "vom-betreiber-gesetzt-123"); n++;
  const inhalt = JSON.parse(readFileSync(join(daten, "gesetzt", GEHEIMNIS_DATEI), "utf8"));
  assert.equal(inhalt.LUKAS_API_TOKEN, undefined); assert.ok(inhalt.LUKAS_TRESOR_SCHLUESSEL); n++;

  const env4 = { LUKAS_DATEN_DIR: join(daten, "voll"), LUKAS_API_TOKEN: "a".repeat(20), LUKAS_TRESOR_SCHLUESSEL: "b".repeat(20) };
  ladeOderErzeugeGeheimnisse(env4);
  assert.equal(existsSync(join(daten, "voll", GEHEIMNIS_DATEI)), false); n++;

  console.log(`check-geheimnisse: ${n} Prüfungen ok`);
} finally {
  rmSync(bau, { recursive: true, force: true });
  rmSync(daten, { recursive: true, force: true });
}
