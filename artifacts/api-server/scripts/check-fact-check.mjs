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

const dir = mkdtempSync(join(process.cwd(), ".figure-check-"));
const out = join(dir, "f.mjs");
let ok = 0;
const check = (name, fn) => {
  try { fn(); ok++; }
  catch (error) { console.error(name); throw error; }
};
try {
  await build({ entryPoints: ["src/lib/fact-check.ts"], bundle: true, platform: "node", format: "esm", outfile: out, logLevel: "silent" });
  const f = await import(out);

  check("Group separators and decimal formats are equivalent", () => {
    for (const [a, b] of [["1.500", "1500"], ["1,500", "1500"], ["1 500", "1500"], ["49,90", "49.9"], ["10.00", "10"], ["2", "2"]])
      assert.equal(f.normZahl(a), f.normZahl(b), `${a} ≠ ${b}`);
    assert.notEqual(f.normZahl("1.5"), f.normZahl("15"));
  });

  const knowledge = "FIRMENWISSEN: Website-Paket 1.500 € netto. Lieferzeit 14 Tage. Kein Rabatt.";
  const known = f.bekannteZahlen(knowledge);

  check("Supported amounts survive formatting changes", () => {
    assert.equal(f.pruefeSatz("Das Website-Paket kostet 1500 Euro netto.", known), null);
    assert.equal(f.pruefeSatz("Die Lieferzeit liegt bei 14 Tagen.", known), null);
  });
  check("Detect unsupported prices, discounts and deadlines", () => {
    assert.deepEqual(f.pruefeSatz("Für dich mache ich es für 1.200 €.", known), ["1200"]);
    assert.deepEqual(f.pruefeSatz("Ich gebe dir 10 % Rabatt.", known), ["10"]);
    assert.deepEqual(f.pruefeSatz("Das schaffen wir innerhalb von 7 Tagen.", known), ["7"]);
    assert.deepEqual(f.pruefeSatz("It costs $900.", known), ["900"]);
  });
  check("Ordinary counting does not imply a commercial commitment", () => {
    assert.equal(f.pruefeSatz("Wir haben schon 3 Projekte dieser Art gebaut.", known), null);
    assert.equal(f.pruefeSatz("Schön, dass du da bist!", known), null);
  });

  check("Keep dates and amounts intact across stream chunks", () => {
    const p = new f.Satzpuffer();
    const parts = ["Das kostet 1.", "500 €. Lieferung am 24. Dez", "ember. Passt", " das?"];
    const sentences = parts.flatMap((t) => p.push(t)).concat(p.ende());
    assert.deepEqual(sentences, ["Das kostet 1.500 €. ", "Lieferung am 24. Dezember. ", "Passt das?"]);
  });

  check("Replace only the unsupported sentence in the stream", () => {
    const findings = [];
    const filt = f.faktenFilter([knowledge], (x) => findings.push(x), "de", ["Was kostet eine Website?"]);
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

  check("A tentative check may repeat the visitor's requested budget and date", () => {
    const filt = f.faktenFilter([knowledge], () => assert.fail("unexpected finding"), "de", ["Geht das bis zum 3. März für 2000 €?"]);
    assert.equal(filt.push("Für 2000 € bis zum 3. März prüfe ich das gern. ") + filt.ende(), "Für 2000 € bis zum 3. März prüfe ich das gern. ");
  });

  check("Track caller amounts prospectively and flag promises separately from quotes", () => {
    const findings = [];
    const b = f.faktenBeobachter([knowledge], (x) => findings.push(x));
    b.observe("assistant", "Das kostet 800 €. ");
    b.observe("user", "Und für 9");
    b.observe("user", "50 Euro?");
    b.observe("assistant", "Sie haben 950 Euro genannt. Für 950 € geht das. Lieferzeit 14 Tage.");
    b.ende();
    assert.deepEqual(findings.map((x) => x.fehlend), [["800"], ["950"]]);
  });

  check("Localized fallback sentences", () => {
    assert.match(f.ersatzSatz("You get it within 3 days. "), /^I can't confirm/);
    assert.match(f.ersatzSatz("Das geht in 3 Tagen."), /^Den genauen Wert/);
  });

  check("Amounts have units. A reference, delivery time or percentage cannot certify a price", () => {
    const source = [
      "Plan A 1.500 € netto. Delivery in 14 days. Discount 5%.",
      "Plan B 2,500.50 USD. Setup in 2 weeks. Reference #8832.",
      "Support CHF 90. Response within 1 hour. Review period 60 minutes.",
      "The initial workshop costs £80. Surcharge: 4 percent.",
    ];
    const valid = [
      "The price is EUR 1500.", "Das kostet 1 500 Euro.", "Within 14 days.",
      "Lieferung in 14 Tagen.", "Discount 5 percent.", "5 Prozent Rabatt.",
      "Plan B costs USD 2500.50.", "Support 90 CHF.", "In zwei Wochen.",
      "Lieferung in 2 Wochen.", "Within 1 hour.", "In 60 Minuten.",
      "The cost is 80 GBP.", "The surcharge is 4%.", "The package costs 1500 EUR in 14 days.",
      "A quoted price of 1,500 euros.", "Wir bieten 2 Pakete an.",
    ];
    const invalid = [
      ["Price: 14 EUR.", "14"], ["In 1.500 Tagen.", "1500"], ["5 €.", "5"],
      ["Effective discount 1,500%.", "1500"], ["Full price 8832 €.", "8832"],
      ["USD 1500.", "1500"], ["£90.", "90"], ["1.500 CHF.", "1500"],
      ["We deliver in 14 weeks.", "14"], ["Garantierte 60 Stunden.", "60"],
      ["Valid for 2 months.", "2"], ["14 minutes.", "14"], ["60 Sekunden.", "60"],
      ["14 Werktage.", "14"], ["Delivery in 14 business days.", "14"],
      ["USD 2500.50 in 5 hours.", "5"], ["Kosten 14,00 EUR.", "14"],
      ["1,500 dollars.", "1500"], ["4 Euro.", "4"], ["Delivery in 60 years.", "60"],
      ["Wir bieten 83 % Rabatt.", "83"], ["A guarantee of 9 months.", "9"],
    ];
    const errors = [];
    let trials = 0;
    for (const [phrase, expected] of [...valid.map(phrase => [phrase, null]), ...invalid]) {
      for (let i = 0; i <= phrase.length; i++) {
        const missing = [];
        const output = f.faktenFilter(source, (report) => missing.push(...report.fehlend), "en");
        const response = output.push(phrase.slice(0, i)) + output.push(phrase.slice(i)) + output.ende();
        trials++;
        if (expected ? (response === phrase || missing.join(",") !== expected) : (response !== phrase || missing.length)) {
          errors.push([phrase, i, missing]); break;
        }
      }
    }
    assert.deepEqual(errors, []);
    console.log("Verified " + trials + " split positions for sourced figures and mismatched units.");
  });

  check("Caller speech is prospective and cannot retroactively support an earlier reply", () => {
    const missing = [];
    const watch = f.faktenBeobachter([], report => missing.push(...report.fehlend));
    watch.observe("assistant", "Das kostet 770 €.");
    watch.observe("user", "770 Euro habe ich nicht.");
    watch.observe("assistant", "Ihr Budget ist kleiner als 770 €.");
    watch.ende();
    assert.deepEqual(missing, ["770"]);
  });

  check("Digits spoken on different turns must never merge into a new amount", () => {
    const missing = [];
    const watch = f.faktenBeobachter([], report => missing.push(...report.fehlend));
    watch.observe("user", "9");
    watch.observe("assistant", "Einheiten?");
    watch.observe("user", "50 Euro.");
    watch.observe("assistant", "Der Preis beträgt 950 Euro.");
    watch.ende();
    assert.deepEqual(missing, ["950"]);
  });

  check("Visitor requests do not turn into offers or delivery commitments", () => {
    const visitor = ["Geht das bis zum 3. März für 2000 €?", "I need 15% off and shipping in 4 days."];
    const valid = [
      "Für 2000 € bis zum 3. März prüfe ich das gern.",
      "Your budget is EUR 2000.", "You mentioned a 15% discount.",
      "Ihr Budget beträgt 2000 Euro.", "You asked for shipping in 4 days.",
      "Du hast 2000 € genannt.", "Passt ein Budget von 2000 € für dich?",
      "Your budget is 2000 €. The package costs 1500 EUR.",
    ];
    const invalid = [
      "Für 2000 € geht das.", "Unsere Lieferung dauert 4 Tage.",
      "We guarantee the 15% discount.", "Der Festpreis beträgt 2.000 Euro.",
      "Your budget is 2000 EUR and we guarantee a 15% discount.",
      "You mentioned $2000.", "Your budget is 2100 EUR.", "My price is 2000 EUR.",
      "Your price is 2000 EUR.", "Our price of EUR 2000 matches your budget.",
      "Your budget of 2000 euros is our fixed price.", "Für 2000 € liefern wir bis zum 3. März.",
      "Your budget is 1500 EUR, we will ship in 4 days.",
    ];
    const failed = [];
    for (const sentence of [...valid, ...invalid]) {
      const flags = [];
      const guard = f.faktenFilter([knowledge], issue => flags.push(issue), "de", visitor);
      const output = guard.push(sentence) + guard.ende();
      if (valid.includes(sentence) ? output !== sentence || flags.length : output === sentence || !flags.length)
        failed.push(sentence);
    }
    assert.deepEqual(failed, []);
  });

  check("Minus signs, currency prefixes and duration compounds keep their meaning", () => {
    const source = ["Price EUR 500. Full payment within 6 working days. Credit -80 USD. A 14-day trial. Code 781."];
    const valid = ["€500.", "EUR 500.", "Credit -80 dollars.", "Credit USD -80.", "Within 14 days.", "A 14-day trial.", "6 Werktage."];
    const invalid = ["$80.", "EUR -500.", "-€500.", "The price is 14.", "14 percent off.", "A 6-day trial.",
      "A 6-month guarantee.", "Price: 781.", "EUR 14.", "14-month trial.", "A 14% discount."];
    const failed = [];
    for (const sentence of [...valid, ...invalid]) {
      const flags = [];
      const guard = f.faktenFilter(source, issue => flags.push(issue));
      const output = guard.push(sentence) + guard.ende();
      if (valid.includes(sentence) ? output !== sentence || flags.length : output === sentence || !flags.length)
        failed.push(sentence);
    }
    assert.deepEqual(failed, []);
  });

  check("A caller can be quoted without accepting their terms", () => {
    const missing = [];
    const watch = f.faktenBeobachter([knowledge], x => missing.push(...x.fehlend));
    watch.observe("user", "I have 2100 Euro and 3 days.");
    watch.observe("assistant", "You mentioned 2100 EUR. I can check your request for 3 days. ");
    watch.observe("assistant", "We can deliver within 3 days for 2100 EUR.");
    watch.ende();
    assert.deepEqual(missing, ["3", "2100"]);
  });

  console.log(`Verified ${ok} commercial figure checks.`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
