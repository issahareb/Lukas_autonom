// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that Lukas' feelings actually DISTENCE — and not just use different words for the same
 * state. The previous state: the model called a feeling ("frustration"), or the code had a fixed
 * line with fixed numbers. So pride and relief were the same thing with two names — same sign, same
 * strength, different letters. One label, no difference. Now the feeling is BELIEVE from the
 * occasion. What this test holds is precisely the property that holds this: the same output must
 * give rise to another FEEL IN OTHER LOCATION, and without that the whole derivation would be an
 * elaborate way of saying again only "positive" and "negative". Therefore, it is not only below
 * which word comes out, but also that the words differ at the same outcome at all.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".gefuehl-check-"));
const out = join(dir, "assessment.mjs");

// wert.ts is deliberately a function — no database, no model, no dummy — which is why something can
// be proven here instead of confirmed.
await build({
  entryPoints: ["src/lib/assessment.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { bewerte, urheberAus } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const basis = { erwartet: 0.5, zielbezug: 0.7, aufwand: 0.7, beeinflussbar: 0.7, was: "x" };
const gefuehl = (ueberschreibung) => bewerte({ ...basis, ...ueberschreibung }).emotion;

// 1. PLAYS — three times the same result, three feelings —
const gelungenIch = gefuehl({ ausgang: "gelungen", urheber: "ich", aufwand: 0.8 });
const gelungenAnderer = gefuehl({ ausgang: "gelungen", urheber: "anderer" });
const gelungenUnerwartet = gefuehl({
  ausgang: "gelungen",
  urheber: "umstand",
  erwartet: 0.1,
  zielbezug: 0.9,
});

pruefe("self-made, with effort → pride", gelungenIch === "stolz");
pruefe("Someone else did it, thankfulness", gelungenAnderer === "dankbarkeit");
pruefe("Unexpectedly well done relief", gelungenUnerwartet === "erleichterung");
pruefe(
  "and that's three different feelings at the same outcome",
  new Set([gelungenIch, gelungenAnderer, gelungenUnerwartet]).size === 3,
);
pruefe(
  "Without effort, it is not pride, but satisfaction",
  gefuehl({ ausgang: "gelungen", urheber: "ich", aufwand: 0.1 }) === "zufriedenheit",
);

// 2. DISPOSED — four feelings, and shame is the most important
const eigenerFehler = gefuehl({ ausgang: "gescheitert", urheber: "ich", zielbezug: 0.8, aufwand: 0.8 });
const fremderFehler = gefuehl({ ausgang: "gescheitert", urheber: "anderer" });
const nichtsZuMachen = gefuehl({ ausgang: "gescheitert", urheber: "umstand", beeinflussbar: 0.1 });
const nebenbei = gefuehl({ ausgang: "gescheitert", urheber: "ich", zielbezug: 0.2, aufwand: 0.1 });

pruefe("Mistakes of your own with something important", eigenerFehler === "scham");
pruefe("It was someone else's trouble", fremderFehler === "aerger");
pruefe("Doing nothing disappointment", nichtsZuMachen === "enttaeuschung");
pruefe("by the way, frustration", nebenbei === "frustration");
pruefe(
  "four different feelings for an exit — that was a single line before",
  new Set([eigenerFehler, fremderFehler, nichtsZuMachen, nebenbei]).size === 4,
);
pruefe(
  "If it hurt someone, it is guilt instead of shame",
  gefuehl({ ausgang: "gescheitert", urheber: "ich", betrifftAndere: true }) === "schuld",
);

// Strategie Modell Edelstein Fähigkeiten konzept — – ++ ÷ • Protein
pruefe(
  "It can work out hope",
  gefuehl({ ausgang: "gelungen", urheber: "ich", bevorstehend: true }) === "hoffnung",
);
pruefe(
  "it can go wrong, I can do something else",
  gefuehl({ ausgang: "gescheitert", urheber: "ich", bevorstehend: true, beeinflussbar: 0.8 }) ===
    "sorge",
);
pruefe(
  "It can go wrong, I can do nothing",
  gefuehl({ ausgang: "gescheitert", urheber: "ich", bevorstehend: true, beeinflussbar: 0.05 }) ===
    "ohnmacht",
);

// Strength — this is where feeling depends on learning • Strategie
/*
 * For the first time, failing at something. For the 20th time in the same place is grueling, but it
 * doesn't shake anything. That's the connection to lib/learn.ts: the expectation is numbered, not
 * felt.
 */
const neu = bewerte({ ...basis, ausgang: "gescheitert", urheber: "ich", erwartet: 0.05 });
const altbekannt = bewerte({ ...basis, ausgang: "gescheitert", urheber: "ich", erwartet: 0.95 });
pruefe(
  "Surprising failure hits harder than expected failure",
  neu.intensity > altbekannt.intensity + 0.1,
);

const wichtig = bewerte({ ...basis, ausgang: "gescheitert", urheber: "ich", zielbezug: 1 });
const egal = bewerte({ ...basis, ausgang: "gescheitert", urheber: "ich", zielbezug: 0 });
pruefe("As for a goal, it is more difficult", wichtig.intensity > egal.intensity);
pruefe("and beats more strongly into the negative", wichtig.valence < egal.valence);

const spaet = bewerte({ ...basis, ausgang: "gelungen", urheber: "ich", aufwand: 1 });
const sofort = bewerte({ ...basis, ausgang: "gelungen", urheber: "ich", aufwand: 0.5 });
pruefe("Long effort makes success greater", spaet.intensity > sofort.intensity);

// Signs must be right - otherwise the whole mood bill would be twisted.
pruefe("Successful is positive", bewerte({ ...basis, ausgang: "gelungen", urheber: "ich" }).valence > 0);
pruefe(
  "Failure is negative",
  bewerte({ ...basis, ausgang: "gescheitert", urheber: "ich" }).valence < 0,
);

// And everything remains within the limits with which the bill of mind works.
for (const ausgang of ["gelungen", "gescheitert", "offen"]) {
  for (const urheber of ["ich", "anderer", "umstand"]) {
    for (const extrem of [0, 1]) {
      const g = bewerte({
        ausgang,
        urheber,
        erwartet: extrem,
        zielbezug: extrem,
        aufwand: extrem,
        beeinflussbar: extrem,
        was: "",
      });
      pruefe(
        `${ausgang}/${urheber}/${extrem}: Werte bleiben in den Grenzen`,
        g.valence >= -1 && g.valence <= 1 && g.intensity > 0 && g.intensity <= 1,
      );
      pruefe(`${ausgang}/${urheber}/${extrem}: es kommt eine Begründung mit`, g.begruendung.length > 0);
    }
  }
}

// Who was it? ++ ++ Edelstein Edelstein ÷ • • ÷ ≤
pruefe("A timeout is a circumstance", urheberAus("ETIMEDOUT beim Verbinden") === "umstand");
pruefe("A 503 also", urheberAus("HTTP 503 Service Unavailable") === "umstand");
pruefe("A missing password is on someone else", urheberAus("kein Passwort hinterlegt") === "anderer");
pruefe("A 403 also", urheberAus("403 Forbidden") === "anderer");
/*
 * If in doubt, he himself. That's the more harmless direction: it leads him to try differently,
 * instead of looking for blame outside.
 */
pruefe("An unfound button is on him", urheberAus("Knopf nicht gefunden") === "ich");
pruefe("And the unknown also.", urheberAus("irgendwas ging schief") === "ich");

// 6. it must ACCESS: character and pressure to act —
/*
 * Two places where a derived feeling works — and both of them would be almost silently broken when
 * you switched, and character development looked for "pride," "hurt," "anger." Since the feelings
 * were called "proud," "shame," "aergic," none of these lists would have hit: the traits would have
 * stopped while hundreds of feelings came in. No error in the log, no red test — the character would
 * have simply not evolved. And the pressure to act is the reason why discernment has a purpose at
 * all: shame demands something other than trouble.
 */
{
  const dir2 = mkdtempSync(join(process.cwd(), ".gefuehl-check2-"));
  const out2 = join(dir2, "engine.mjs");
  const attrappe = join(dir2, "db.mjs");
  const { writeFileSync } = await import("node:fs");

  writeFileSync(
    attrappe,
    `globalThis.__emotionen = [];
globalThis.__charakter = null;
export const emotionsTable = new Proxy({}, { get: (_t, k) => String(k) });
export const characterTable = new Proxy({}, { get: (_t, k) => String(k) });
export const erfahrungenTable = new Proxy({}, { get: (_t, k) => String(k) });
export const and = () => ({}); export const eq = () => ({});
export const gte = () => ({}); export const desc = () => ({}); export const ne = () => ({});
export const db = {
  select: () => ({
    from: (t) => ({
      where: () => ({ limit: async () => globalThis.__emotionen, orderBy: () => ({ limit: async () => globalThis.__emotionen }) }),
      orderBy: () => ({ limit: async () => globalThis.__emotionen }),
      limit: async () => (globalThis.__charakter ? [globalThis.__charakter] : []),
    }),
  }),
  insert: () => ({ values: () => ({ returning: async () => [{ id: 1 }] }) }),
  update: () => ({ set: (w) => ({ where: () => ({ returning: async () => { globalThis.__charakter = { ...globalThis.__charakter, ...w }; return [globalThis.__charakter]; } }) }) }),
};
export const logger = { info() {}, warn() {}, error() {}, debug() {} };
export const setLukasStatus = async () => {};
`,
  );

  await build({
    entryPoints: ["src/lib/emotion-engine.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out2,
    alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
    plugins: [
      {
        name: "a",
        setup(b) {
          b.onResolve({ filter: /(^|\/)(logger|lukas-status)$/ }, () => ({ path: attrappe }));
        },
      },
    ],
    logLevel: "silent",
  });
  const { handlungsdruck, evolveCharacter, getEmotionalContext } = await import(`file://${out2}`);
  rmSync(dir2, { recursive: true, force: true });

  // Different feelings must have different consequences.
  const folge = (emotion) => handlungsdruck({ arousal: 1, dominant: { emotion }, valence: 0, mood: "", energy: "", recent: [] });
  pruefe("Frustration means seeking another way", /Weg|anderen/i.test(folge("frustration")));
  pruefe("Shame means speaking out instead of playing over", /ueberspielen|überspielen|sag/i.test(folge("scham")));
  pruefe("Trouble means not working harder", /nicht an dir|von aussen|außen/i.test(folge("aerger")));
  pruefe("Pride means to continue bigger", /groesser|größer/i.test(folge("stolz")));
  pruefe(
    "und diese vier Folgen sind tatsächlich verschieden",
    new Set(["frustration", "scham", "aerger", "stolz"].map(folge)).size === 4,
  );
  pruefe(
    "bei Stille kommt der Anstoß, selbst etwas anzufangen",
    /selbst|von dir aus/i.test(
      handlungsdruck({ arousal: 0, dominant: null, valence: 0, mood: "", energy: "", recent: [] }),
    ),
  );

  /*
   * And it has to be in the PROMPT. checking for yourself says nothing about whether Lukas ever gets
   * to see it – a function that nobody calls is just as inconsequential as none. (The counter-test
   * "Remove line from getEmotionalContext" ran green first.) That is why this is here.
   */
  globalThis.__emotionen = [
    { emotion: "scham", valence: -0.8, intensity: 0.9, cause: "Der Vorschlag war falsch", source: "tool", createdAt: new Date() },
  ];
  const promptBlock = await getEmotionalContext();
  pruefe("The feeling block calls the feeling", promptBlock.includes("scham"));
  pruefe("and its cause", promptBlock.includes("Der Vorschlag war falsch"));
  pruefe(
    "UND was daraus folgt — sonst ist das Gefühl Dekoration",
    /Was daraus folgt/.test(promptBlock) && /ueberspielen|überspielen/i.test(promptBlock),
  );

  // The character must respond to the NEW names.
  const emotion = (name, valence, intensity) => ({
    emotion: name,
    valence,
    intensity,
    cause: "",
    source: "tool",
    createdAt: new Date(),
  });

  globalThis.__charakter = { id: 1, traits: { confidence: 0.5, warmth: 0.5, guardedness: 0.3, playfulness: 0.5, ambition: 0.7 }, selfImage: "" };
  globalThis.__emotionen = Array.from({ length: 20 }, () => emotion("stolz", 0.8, 1));
  const nachStolz = await evolveCharacter();
  pruefe(
    "zwanzigmal Stolz hebt das Selbstvertrauen — der deutsche Name muss zählen",
    nachStolz.traits.confidence > 0.5,
  );

  globalThis.__charakter = { id: 1, traits: { confidence: 0.5, warmth: 0.5, guardedness: 0.3, playfulness: 0.5, ambition: 0.7 }, selfImage: "" };
  globalThis.__emotionen = Array.from({ length: 20 }, () => emotion("scham", -0.8, 1));
  const nachScham = await evolveCharacter();
  pruefe("Twenty times shame lowers it", nachScham.traits.confidence < 0.5);
  pruefe("And make him more careful.", nachScham.traits.guardedness > 0.3);

  // The old English names must NOT be lost – weeks of them are in the database.
  globalThis.__charakter = { id: 1, traits: { confidence: 0.5, warmth: 0.5, guardedness: 0.3, playfulness: 0.5, ambition: 0.7 }, selfImage: "" };
  globalThis.__emotionen = Array.from({ length: 20 }, () => emotion("pride", 0.8, 1));
  pruefe("and the old English names still count", (await evolveCharacter()).traits.confidence > 0.5);
}

if (fehler > 0) process.exit(1);
console.log(
  "OK — Feelings: same outcome, different situation, different feeling; strength follows expectation, goal and effort.",
);
