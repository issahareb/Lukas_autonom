// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Fact check for customer conversations: Figures with price, percentage or deadline reference only
 * go out if they have a source.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(process.cwd(), ".faktenpruefung-check-"));
const out = join(dir, "f.mjs");
let ok = 0;
const fall = (name, fn) => { fn(); ok++; };
try {
  await build({ entryPoints: ["src/lib/fact-check.ts"], bundle: true, platform: "node", format: "esm", outfile: out, logLevel: "silent" });
  const f = await import(out);

  fall("Zahlenformate werden gleich behandelt", () => {
    for (const [a, b] of [["1.500", "1500"], ["1,500", "1500"], ["1 500", "1500"], ["49,90", "49.9"], ["10.00", "10"], ["2", "2"]])
      assert.equal(f.normZahl(a), f.normZahl(b), `${a} ≠ ${b}`);
    assert.notEqual(f.normZahl("1.5"), f.normZahl("15"));
  });

  const knowledge = "FIRMENWISSEN: Website-Paket 1.500 € netto. Lieferzeit 14 Tage. Kein Rabatt.";
  const known = f.bekannteZahlen(knowledge);

  fall("belegte Zahl darf hinaus, egal wie geschrieben", () => {
    assert.equal(f.pruefeSatz("Das Website-Paket kostet 1500 Euro netto.", known), null);
    assert.equal(f.pruefeSatz("Die Lieferzeit liegt bei 14 Tagen.", known), null);
  });
  fall("erfundener Preis, Rabatt und Frist fallen auf", () => {
    assert.deepEqual(f.pruefeSatz("Für dich mache ich es für 1.200 €.", known), ["1200"]);
    assert.deepEqual(f.pruefeSatz("Ich gebe dir 10 % Rabatt.", known), ["10"]);
    assert.deepEqual(f.pruefeSatz("Das schaffen wir innerhalb von 7 Tagen.", known), ["7"]);
    assert.deepEqual(f.pruefeSatz("It costs $900.", known), ["900"]);
  });
  fall("Zahlen ohne Zusage-Bezug sind nicht prüfpflichtig", () => {
    assert.equal(f.pruefeSatz("Wir haben schon 3 Projekte dieser Art gebaut.", known), null);
    assert.equal(f.pruefeSatz("Schön, dass du da bist!", known), null);
  });

  fall("Satzpuffer trennt nicht in Zahlen und Daten", () => {
    const p = new f.Satzpuffer();
    const parts = ["Das kostet 1.", "500 €. Lieferung am 24. Dez", "ember. Passt", " das?"];
    const sentences = parts.flatMap((t) => p.push(t)).concat(p.ende());
    assert.deepEqual(sentences, ["Das kostet 1.500 €. ", "Lieferung am 24. Dezember. ", "Passt das?"]);
  });

  fall("Strom: erfundener Satz wird ersetzt, der Rest kommt unverändert", () => {
    const findings = [];
    const filt = f.faktenFilter([knowledge, "Was kostet eine Website?"], (x) => findings.push(x));
    const text = "Gute Frage! Das Paket kostet 1.500 € netto. Heute bekommst du 15 % Nachlass. Meld dich gern.";
    let outValue = "";
    for (let i = 0; i < text.length; i += 7) outValue += filt.push(text.slice(i, i + 7));
    outValue += filt.ende();
    assert.ok(outValue.startsWith("Gute Frage! Das Paket kostet 1.500 € netto. "));
    assert.ok(!outValue.includes("15 %"), outValue);
    assert.match(outValue, /nicht verbindlich nennen/);
    assert.ok(outValue.endsWith("Meld dich gern."));
    assert.deepEqual(findings.map((x) => x.fehlend), [["15"]]);
  });

  fall("Zahl aus der Besuchernachricht gilt als Quelle", () => {
    const filt = f.faktenFilter([knowledge, "Geht das bis zum 3. März für 2000 €?"], () => assert.fail("kein Fund erwartet"));
    assert.equal(filt.push("Für 2000 € bis zum 3. März prüfe ich das gern. ") + filt.ende(), "Für 2000 € bis zum 3. März prüfe ich das gern. ");
  });

  fall("Telefon: nur markieren, Worte des Anrufers zählen ab dann", () => {
    const findings = [];
    const b = f.faktenBeobachter([knowledge], (x) => findings.push(x));
    b.observe("assistant", "Das kostet 800 €. ");
    b.observe("user", "Und für 9");
    b.observe("user", "50 Euro?");
    b.observe("assistant", "Für 950 € geht das. Lieferzeit 14 Tage.");
    b.ende();
    assert.deepEqual(findings.map((x) => x.fehlend), [["800"]]);
  });

  fall("englischer Ersatzsatz für englische Antworten", () => {
    assert.match(f.ersatzSatz("You get it within 3 days. "), /^I can't confirm/);
    assert.match(f.ersatzSatz("Das geht in 3 Tagen."), /^Den genauen Wert/);
  });

  console.log(`check-faktenpruefung: ${ok} Fälle ok`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
