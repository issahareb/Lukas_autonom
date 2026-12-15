/*
 * Betreibername in den Prompts (LUKAS_OWNER_NAME):
 *   - ohne Angabe: Prompts Zeichen fuer Zeichen unveraendert (Prompt-Cache)
 *   - mit Namen: kein "Issa" mehr im Anzeigetext, Genitiv korrekt,
 *     Werkzeugnamen (melde_dich_bei_issa) unveraendert, Abschnittsanker
 *     der Prompt-Auswahl finden weiter ihren Abschnitt
 *   - ungueltige Namen fallen auf den Standard zurueck
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(process.cwd(), ".betreiber-check-"));
const eintrag = join(dir, "e.ts");
const src = (f) => join(process.cwd(), "src/lib", f);
writeFileSync(eintrag, `
export { LUKAS_SOUL, LUKAS_SYSTEM_PROMPT } from "${src("lukas-soul.ts")}";
export * from "${src("lukas-prompt-auswahl.ts")}";
export * from "${src("betreiber.ts")}";
`);
const out = join(dir, "t.mjs");
await build({ entryPoints: [eintrag], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent", packages: "external" });

try {
  delete process.env.LUKAS_OWNER_NAME;
  const std = await import(`file://${out}?standard`);
  assert.equal(std.betreiberName(), "Issa");
  const probe = "Issa und Issas Droplet, OWNER: ISSA, melde_dich_bei_issa";
  assert.equal(std.mitBetreiber(probe), probe, "ohne LUKAS_OWNER_NAME unveraendert");
  assert.match(std.LUKAS_SOUL, /## OWNER: ISSA/);
  assert.match(std.LUKAS_SOUL, /Issas Code/);

  process.env.LUKAS_OWNER_NAME = "Max";
  const max = await import(`file://${out}?max`);
  assert.equal(max.mitBetreiber(probe), "Max und Max' Droplet, OWNER: MAX, melde_dich_bei_issa");
  for (const [name, text] of [["LUKAS_SOUL", max.LUKAS_SOUL], ["LUKAS_SYSTEM_PROMPT", max.LUKAS_SYSTEM_PROMPT]]) {
    assert.doesNotMatch(text, /\bIssas?\b|\bISSAS?\b/, `${name} enthaelt noch den Standardnamen`);
    assert.match(text, /\bMax\b/);
  }
  assert.match(max.LUKAS_SOUL, /melde_dich_bei_issa/, "Werkzeugname bleibt");
  assert.match(max.LUKAS_SOUL, /## OWNER: MAX/);

  process.env.LUKAS_OWNER_NAME = "Lena";
  const lena = await import(`file://${out}?lena`);
  assert.equal(lena.mitBetreiber("Issas Code"), "Lenas Code");

  process.env.LUKAS_OWNER_NAME = "<script>";
  const boese = await import(`file://${out}?boese`);
  assert.equal(boese.betreiberName(), "Issa", "ungueltiger Name faellt auf Standard zurueck");
  console.log("OK — Betreibername: Standard unveraendert, eigener Name ersetzt Anzeigetext (Genitiv), Werkzeugnamen und Prompt-Abschnitte bleiben intakt.");
} finally {
  delete process.env.LUKAS_OWNER_NAME;
  rmSync(dir, { recursive: true, force: true });
}
