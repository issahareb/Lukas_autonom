// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Operator name in the prompts: - in the code is no name, only {{BETREIBER}},
 * {{BEPROVERS}},{{BETRAIBER_GROSS}} - without profile and without LUKAS_OWNER_NAME: neutral
 * "Operator" - with name: first name, genitive correct, tool names remain, profile disables env -
 * unguilty names fall back to neutral
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(process.cwd(), ".betreiber-check-"));
const entry = join(dir, "e.ts");
const src = (f) => join(process.cwd(), "src/lib", f);
writeFileSync(entry, `
export { LUKAS_SOUL, LUKAS_SYSTEM_PROMPT } from "${src("lukas-soul.ts")}";
export * from "${src("lukas-prompt-selection.ts")}";
export * from "${src("operator.ts")}";
`);
const out = join(dir, "t.mjs");
await build({ entryPoints: [entry], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent", packages: "external" });

try {
  delete process.env.LUKAS_OWNER_NAME;
  const hours = await import(`file://${out}?standard`);
  assert.equal(hours.betreiberName(), "Betreiber");
  const probe = "{{BETREIBER}} und {{BETREIBERS}} Droplet, OWNER: {{BETREIBER_GROSS}}, melde_dich_beim_betreiber";
  assert.equal(hours.mitBetreiber(probe), "Betreiber und Betreibers Droplet, OWNER: BETREIBER, melde_dich_beim_betreiber");
  assert.equal(hours.mitBetreiber("ohne Platzhalter"), "ohne Platzhalter", "Text ohne Platzhalter bleibt byte-gleich");
  assert.match(hours.LUKAS_SOUL, /## OWNER: \{\{BETREIBER_GROSS\}\}/, "die Rohfassung traegt nur Platzhalter");
  for (const [name, text] of [["LUKAS_SOUL", hours.LUKAS_SOUL], ["LUKAS_SYSTEM_PROMPT", hours.LUKAS_SYSTEM_PROMPT]]) {
    const withoutAuthor = text.replaceAll("Issa Hareb", "").replaceAll("issahareb.me", "");
    assert.match(text, /Issa Hareb/, `${name} nennt den Urheber`);
    assert.doesNotMatch(withoutAuthor, /\bIssas?\b|\bISSAS?\b/, `${name} enthaelt ausser dem Urheber noch persoenliche Daten`);
  }

  process.env.LUKAS_OWNER_NAME = "Max Mustermann";
  const max = await import(`file://${out}?max`);
  assert.equal(max.betreiberName(), "Max", "Prompts nutzen den Vornamen");
  assert.equal(max.betreiberVollname(), "Max Mustermann");
  assert.equal(max.mitBetreiber(probe), "Max und Max' Droplet, OWNER: MAX, melde_dich_beim_betreiber");
  const soul = max.mitBetreiber(max.LUKAS_SOUL);
  assert.match(soul, /## OWNER: MAX/);
  assert.match(soul, /melde_dich_beim_betreiber/, "Werkzeugname bleibt");
  assert.doesNotMatch(soul, /\{\{BETREIBER/, "kein Platzhalter bleibt stehen");

  process.env.LUKAS_OWNER_NAME = "Lena";
  const lena = await import(`file://${out}?lena`);
  assert.equal(lena.mitBetreiber("{{BETREIBERS}} Code"), "Lenas Code");
  lena.setzeProfilStand({ name: "Anna Beispiel", art: "privat", firma: null, branche: null, website: null, ort: null, kontaktEmail: null, telefonOeffentlich: null, ueber: null, eingerichtet: true });
  assert.equal(lena.betreiberName(), "Anna", "Profil schlaegt LUKAS_OWNER_NAME");
  assert.equal(lena.betreiberIstUrheber(), false);
  lena.setzeProfilStand({ name: "Issa Hareb", art: "selbststaendig", firma: null, branche: null, website: null, ort: null, kontaktEmail: null, telefonOeffentlich: null, ueber: null, eingerichtet: true });
  assert.equal(lena.betreiberIstUrheber(), true, "der Urheber wird am vollen Namen erkannt");

  process.env.LUKAS_OWNER_NAME = "<script>";
  const malicious = await import(`file://${out}?boese`);
  assert.equal(malicious.betreiberName(), "Betreiber", "ungueltiger Name faellt auf neutral zurueck");
  console.log("OK — operator name: neutral without indication, profile before env, first name and genitive, tool name and creator recognition intact.");
} finally {
  delete process.env.LUKAS_OWNER_NAME;
  rmSync(dir, { recursive: true, force: true });
}
