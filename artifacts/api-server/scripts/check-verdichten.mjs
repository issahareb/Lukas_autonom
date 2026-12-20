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
 * savings: Luke thought he had read the whole page. 5. Cutting twice doesn't eat himself further.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".verdicht-check-"));
const out = join(dir, "v.mjs");

await build({
  stdin: {
    contents: 'export * from "./src/lib/ai/verdichten.ts"; export { mitErgebnisAblage } from "./src/lib/ai/ergebnis-ablage.ts";',
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { verdichteWerkzeugErgebnisse, ersparnis, VERDICHTET_MARKE, mitErgebnisAblage } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) { console.error(`FEHLER: ${was}`); fehler++; }
};

const werkzeug = (id, text) => ({ role: "tool", tool_call_id: id, content: text });
const lang = (n, zeichen = 15000) =>
  `SEITE ${n} ANFANG ` + "x".repeat(zeichen) + ` SEITE ${n} ENDE`;

// A typical five-round research ÷ — - – —
{
  const convo = [
    { role: "system", content: "Du bist Lukas." },
    { role: "user", content: "Recherchier das mal." },
    werkzeug("a", lang("A")),
    werkzeug("b", lang("B")),
    werkzeug("c", lang("C")),
    werkzeug("d", lang("D")),
    werkzeug("e", lang("E")),
  ];

  const neu = verdichteWerkzeugErgebnisse(convo);
  const gespart = ersparnis(convo, neu);

  pruefe("The list remains the same length – nothing is thrown away", neu.length === convo.length);
  pruefe("It is noticeably saved", gespart > 30_000);

  // The three oldest are shortened...
  for (const [i, name] of [[2, "A"], [3, "B"], [4, "C"]]) {
    pruefe(`Ergebnis ${name} ist gekürzt`, neu[i].content.includes(VERDICHTET_MARKE));
    pruefe(`von ${name} steht der Anfang noch da`, neu[i].content.includes(`SEITE ${name} ANFANG`));
    pruefe("And the end too", neu[i].content.includes(`SEITE ${name} ENDE`));
  }

  /*
   * Two, not one: in a round, several tools can run, and the model regularly compares the result of
   * just with the one before it.
   */
  pruefe("The most recent result remains complete", neu[6].content === convo[6].content);
  pruefe("The penultimate also", neu[5].content === convo[5].content);

  // Other roles are never touched.
  pruefe("The system prompt remains", neu[0].content === "Du bist Lukas.");
  pruefe("The question remains", neu[1].content === "Recherchier das mal.");
}

// Short is short Strategie Modell Edelstein Fähigkeiten konzept ++ — – ÷ philosophie • Protein
{
  const convo = [
    werkzeug("a", "Der Befehl lief durch. Exit 0."),
    werkzeug("b", "OK"),
    werkzeug("c", "fertig"),
    werkzeug("d", "auch fertig"),
  ];
  const neu = verdichteWerkzeugErgebnisse(convo);
  pruefe("Short results are not touched", neu === convo);
}

// 3. abbreviated to visible, with way back —
{
  const convo = [werkzeug("a", lang("A")), werkzeug("b", "x"), werkzeug("c", "y")];
  const eingeschraenkt = verdichteWerkzeugErgebnisse(convo);
  pruefe("without order no foreign reference", !eingeschraenkt[0].content.includes("lies_ergebnis"));
  const neu = await mitErgebnisAblage(async () => verdichteWerkzeugErgebnisse(convo));
  const text = neu[0].content;
  pruefe("It says that it has been cut.", text.includes(VERDICHTET_MARKE));
  pruefe("with the number of characters removed", /\d[\d.]* Zeichen/.test(text));
  pruefe("How to get the rest back", /offset/.test(text));
  pruefe(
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
    entryPoints: ["src/lib/ai/verdichten.ts"],
    bundle: true, format: "esm", platform: "node", outfile: out3, logLevel: "silent",
  });
  const eng = await import(`file://${out3}`);
  rmSync(dir3, { recursive: true, force: true });

  const convo = [werkzeug("a", lang("A")), werkzeug("b", "x"), werkzeug("c", "y")];
  const einmal = eng.verdichteWerkzeugErgebnisse(convo);
  pruefe("for narrow threshold is shortened at all", einmal[0].content !== convo[0].content);
  pruefe(
    "und das Ergebnis liegt WIEDER über der Schwelle — sonst prüft dieser Test nichts",
    einmal[0].content.length > 800,
  );

  const zweimal = eng.verdichteWerkzeugErgebnisse(einmal);
  const dreimal = eng.verdichteWerkzeugErgebnisse(zweimal);
  pruefe("Cutting twice doesn't change anything", zweimal[0].content === einmal[0].content);
  pruefe("Three times not even three times.", dreimal[0].content === einmal[0].content);
  pruefe("And nothing is saved anymore", eng.ersparnis(einmal, dreimal) === 0);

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
  const convo = [werkzeug("a", original), werkzeug("b", "x"), werkzeug("c", "y")];
  verdichteWerkzeugErgebnisse(convo);
  pruefe("The handed over list is not changed", convo[0].content === original);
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
  pruefe(
    "ein langer System-Prompt wird NICHT gekürzt — der ist der gecachte Teil",
    verdichteWerkzeugErgebnisse(convo) === convo,
  );
}

if (fehler > 0) process.exit(1);
console.log(
  "OK — Consolidation: Old and long are shortened, the youngest remains visible instead of silent, and not twice.",
);
