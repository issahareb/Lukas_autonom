// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that old tool results are vaporized — and that nothing goes away that Lukas needs right now.
 * The problem: a fetch_url delivers up to 15,000 characters. They'll be in conversation afterwards
 * and go back to the full end of every round, in the non-cached part, so at full price. After five
 * rounds of research, 45,000 characters of raw text will be paid again in rounds six, seven and
 * eight. Five qualities, and the third is that which makes this a danger: 1 long old things are cut
 * short; 2 short things remain as they are — shorts cost information, that is only worthwhile with
 * masses. 3 The most recent results remain untouched. What was just picked up is what he works with.
 * 4. Cutting off is visible, not silent. Cutting it off would be a worse version of the same
 * savings: Lukas thought he had read the whole page. 5. Cutting twice doesn't eat himself further.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".verdicht-check-"));
const out = join(dir, "v.mjs");

await build({
  stdin: {
    contents: 'export * from "./src/lib/ai/compact.ts"; export { mitErgebnisAblage } from "./src/lib/ai/result-store.ts";',
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { verdichteWerkzeugErgebnisse: compactToolResults, ersparnis: savings, VERDICHTET_MARKE: COMPACTED_MARKER, mitErgebnisAblage: withResultStorage } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) { console.error(`FEHLER: ${was}`); errorValue++; }
};

const tool = (id, text) => ({ role: "tool", tool_call_id: id, content: text });
const lang = (n, characters = 15000) =>
  `SEITE ${n} ANFANG ` + "x".repeat(characters) + ` SEITE ${n} ENDE`;

// A typical five-round research ÷ — - – —
{
  const convo = [
    { role: "system", content: "Du bist Lukas." },
    { role: "user", content: "Recherchier das mal." },
    tool("a", lang("A")),
    tool("b", lang("B")),
    tool("c", lang("C")),
    tool("d", lang("D")),
    tool("e", lang("E")),
  ];

  const newValue = compactToolResults(convo);
  const saved = savings(convo, newValue);

  check("The list remains the same length – nothing is thrown away", newValue.length === convo.length);
  check("It is noticeably saved", saved > 30_000);

  // The three oldest are shortened...
  for (const [i, name] of [[2, "A"], [3, "B"], [4, "C"]]) {
    check(`Ergebnis ${name} ist gekürzt`, newValue[i].content.includes(COMPACTED_MARKER));
    check(`von ${name} steht der Anfang noch da`, newValue[i].content.includes(`SEITE ${name} ANFANG`));
    check("And the end too", newValue[i].content.includes(`SEITE ${name} ENDE`));
  }

  /*
   * Two, not one: in a round, several tools can run, and the model regularly compares the result of
   * just with the one before it.
   */
  check("The most recent result remains complete", newValue[6].content === convo[6].content);
  check("The penultimate also", newValue[5].content === convo[5].content);

  // Other roles are never touched.
  check("The system prompt remains", newValue[0].content === "Du bist Lukas.");
  check("The question remains", newValue[1].content === "Recherchier das mal.");
}

// Short is short Strategie Modell Edelstein Fähigkeiten konzept ++ — – ÷ philosophie • Protein
{
  const convo = [
    tool("a", "Der Befehl lief durch. Exit 0."),
    tool("b", "OK"),
    tool("c", "fertig"),
    tool("d", "auch fertig"),
  ];
  const newValue = compactToolResults(convo);
  check("Short results are not touched", newValue === convo);
}

// 3. abbreviated to visible, with way back —
{
  const convo = [tool("a", lang("A")), tool("b", "x"), tool("c", "y")];
  const limited = compactToolResults(convo);
  check("without order no foreign reference", !limited[0].content.includes("lies_ergebnis"));
  const newValue = await withResultStorage(async () => compactToolResults(convo));
  const text = newValue[0].content;
  check("It says that it has been cut.", text.includes(COMPACTED_MARKER));
  check("with the number of characters removed", /\d[\d.]* Zeichen/.test(text));
  check("How to get the rest back", /offset/.test(text));
  check(
    "der Grund steht dabei, nicht nur die Tatsache",
    /erneut bezahlt|bezahlt würden/.test(text),
  );
}

// ── 4. Zweimal kürzen frisst sich nicht weiter hinein ─────────────────────
/*
 * The case occurs with EVERY round: the same list goes through again. Without this lock, nothing
 * would be left of a result after ten rounds — unnoticed, because the mark is already on.
 */
{
  /*
   * With the defaults, the result cut short is already below the threshold — so the first attempt of
   * this test did NOTHING check: the cross-check "Remove lock" went through the green. This is
   * exactly the situation that arises when someone turns LUKAS_VERDICHTEN_AB down — and then the
   * candle without a lock eats itself in every round, unnoticed, because the mark is already on.
   */
  const dir3 = mkdtempSync(join(process.cwd(), ".verdicht-eng-"));
  const out3 = join(dir3, "v.mjs");
  process.env.LUKAS_VERDICHTEN_AB = "800";
  process.env.LUKAS_VERDICHTEN_KOPF = "1200";
  process.env.LUKAS_VERDICHTEN_FUSS = "400";
  await build({
    entryPoints: ["src/lib/ai/compact.ts"],
    bundle: true, format: "esm", platform: "node", outfile: out3, logLevel: "silent",
  });
  const eng = await import(`file://${out3}`);
  rmSync(dir3, { recursive: true, force: true });

  const convo = [tool("a", lang("A")), tool("b", "x"), tool("c", "y")];
  const once = eng.verdichteWerkzeugErgebnisse(convo);
  check("for narrow threshold is shortened at all", once[0].content !== convo[0].content);
  check(
    "und das Ergebnis liegt WIEDER über der Schwelle — sonst prüft dieser Test nichts",
    once[0].content.length > 800,
  );

  const twice = eng.verdichteWerkzeugErgebnisse(once);
  const thrice = eng.verdichteWerkzeugErgebnisse(twice);
  check("Cutting twice doesn't change anything", twice[0].content === once[0].content);
  check("Three times not even three times.", thrice[0].content === once[0].content);
  check("And nothing is saved anymore", eng.ersparnis(once, thrice) === 0);

  delete process.env.LUKAS_VERDICHTEN_AB;
  delete process.env.LUKAS_VERDICHTEN_KOPF;
  delete process.env.LUKAS_VERDICHTEN_FUSS;
}

// Edelstein — ÷ • konzept Strategie ++
/*
 * Only the version for THIS call will be shortened, the conversation will be stored elsewhere, and
 * that is where the full text belongs.
 */
{
  const original = lang("A");
  const convo = [tool("a", original), tool("b", "x"), tool("c", "y")];
  compactToolResults(convo);
  check("The handed over list is not changed", convo[0].content === original);
}

// Without tool results, nothing happens ÷ Strategie konzept Strategie
{
  /*
   * THREE long messages, not two. With two, the rule of "remaining the youngest two" protects both
   * anyway — so the first attempt of this test did not test anything, and the counter-test "also
   * system and question kurzen" ran through gren.
   */
  const convo = [
    { role: "system", content: "x".repeat(50_000) },
    { role: "user", content: "y".repeat(50_000) },
    { role: "assistant", content: "z".repeat(50_000) },
  ];
  check(
    "ein langer System-Prompt wird NICHT gekürzt — der ist der gecachte Teil",
    compactToolResults(convo) === convo,
  );
}

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Consolidation: Old and long are shortened, the youngest remains visible instead of silent, and not twice.",
);
