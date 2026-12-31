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

const { bewerte: score, urheberAus: authorOff } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const basis = { erwartet: 0.5, zielbezug: 0.7, aufwand: 0.7, beeinflussbar: 0.7, was: "x" };
const emotionValue = (override) => score({ ...basis, ...override }).emotion;

// 1. PLAYS — three times the same result, three feelings —
const succeededSelf = emotionValue({ ausgang: "gelungen", urheber: "ich", aufwand: 0.8 });
const succeededOther = emotionValue({ ausgang: "gelungen", urheber: "anderer" });
const succeededUnexpected = emotionValue({
  ausgang: "gelungen",
  urheber: "umstand",
  erwartet: 0.1,
  zielbezug: 0.9,
});

check("self-made, with effort → pride", succeededSelf === "stolz");
check("Someone else did it, thankfulness", succeededOther === "dankbarkeit");
check("Unexpectedly well done relief", succeededUnexpected === "erleichterung");
check(
  "and that's three different feelings at the same outcome",
  new Set([succeededSelf, succeededOther, succeededUnexpected]).size === 3,
);
check(
  "Without effort, it is not pride, but satisfaction",
  emotionValue({ ausgang: "gelungen", urheber: "ich", aufwand: 0.1 }) === "zufriedenheit",
);

// 2. DISPOSED — four feelings, and shame is the most important
const ownError = emotionValue({ ausgang: "gescheitert", urheber: "ich", zielbezug: 0.8, aufwand: 0.8 });
const externalError = emotionValue({ ausgang: "gescheitert", urheber: "anderer" });
const nothingToMake = emotionValue({ ausgang: "gescheitert", urheber: "umstand", beeinflussbar: 0.1 });
const background = emotionValue({ ausgang: "gescheitert", urheber: "ich", zielbezug: 0.2, aufwand: 0.1 });

check("Mistakes of your own with something important", ownError === "scham");
check("It was someone else's trouble", externalError === "aerger");
check("Doing nothing disappointment", nothingToMake === "enttaeuschung");
check("by the way, frustration", background === "frustration");
check(
  "four different feelings for an exit — that was a single line before",
  new Set([ownError, externalError, nothingToMake, background]).size === 4,
);
check(
  "If it hurt someone, it is guilt instead of shame",
  emotionValue({ ausgang: "gescheitert", urheber: "ich", betrifftAndere: true }) === "schuld",
);

// Strategy model gemstone skills concept — – ++ ÷ • Protein
check(
  "It can work out hope",
  emotionValue({ ausgang: "gelungen", urheber: "ich", bevorstehend: true }) === "hoffnung",
);
check(
  "it can go wrong, I can do something else",
  emotionValue({ ausgang: "gescheitert", urheber: "ich", bevorstehend: true, beeinflussbar: 0.8 }) ===
    "sorge",
);
check(
  "It can go wrong, I can do nothing",
  emotionValue({ ausgang: "gescheitert", urheber: "ich", bevorstehend: true, beeinflussbar: 0.05 }) ===
    "ohnmacht",
);

// Strength — this is where feeling depends on learning • Strategie
/*
 * For the first time, failing at something. For the 20th time in the same place is grueling, but it
 * doesn't shake anything. That's the connection to lib/learn.ts: the expectation is numbered, not
 * felt.
 */
const newValue = score({ ...basis, ausgang: "gescheitert", urheber: "ich", erwartet: 0.05 });
const known = score({ ...basis, ausgang: "gescheitert", urheber: "ich", erwartet: 0.95 });
check(
  "Surprising failure hits harder than expected failure",
  newValue.intensity > known.intensity + 0.1,
);

const important = score({ ...basis, ausgang: "gescheitert", urheber: "ich", zielbezug: 1 });
const any = score({ ...basis, ausgang: "gescheitert", urheber: "ich", zielbezug: 0 });
check("As for a goal, it is more difficult", important.intensity > any.intensity);
check("and beats more strongly into the negative", important.valence < any.valence);

const late = score({ ...basis, ausgang: "gelungen", urheber: "ich", aufwand: 1 });
const immediately = score({ ...basis, ausgang: "gelungen", urheber: "ich", aufwand: 0.5 });
check("Long effort makes success greater", late.intensity > immediately.intensity);

// Signs must be right - otherwise the whole mood bill would be twisted.
check("Successful is positive", score({ ...basis, ausgang: "gelungen", urheber: "ich" }).valence > 0);
check(
  "Failure is negative",
  score({ ...basis, ausgang: "gescheitert", urheber: "ich" }).valence < 0,
);

// And everything remains within the limits with which the bill of mind works.
for (const outcome of ["gelungen", "gescheitert", "offen"]) {
  for (const author of ["ich", "anderer", "umstand"]) {
    for (const extremely of [0, 1]) {
      const g = score({
        ausgang: outcome,
        urheber: author,
        erwartet: extremely,
        zielbezug: extremely,
        aufwand: extremely,
        beeinflussbar: extremely,
        was: "",
      });
      check(
        `${outcome}/${author}/${extremely}: Werte bleiben in den Grenzen`,
        g.valence >= -1 && g.valence <= 1 && g.intensity > 0 && g.intensity <= 1,
      );
      check(`${outcome}/${author}/${extremely}: es kommt eine Begründung mit`, g.begruendung.length > 0);
    }
  }
}

// Who was it? ++ ++
check("A timeout is a circumstance", authorOff("ETIMEDOUT beim Verbinden") === "umstand");
check("A 503 also", authorOff("HTTP 503 Service Unavailable") === "umstand");
check("A missing password is on someone else", authorOff("kein Passwort hinterlegt") === "anderer");
check("A 403 also", authorOff("403 Forbidden") === "anderer");
/*
 * If in doubt, he himself. That's the more harmless direction: it leads him to try differently,
 * instead of looking for blame outside.
 */
check("An unfound button is on him", authorOff("Knopf nicht gefunden") === "ich");
check("And the unknown also.", authorOff("irgendwas ging schief") === "ich");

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
  const mock = join(dir2, "db.mjs");
  const { writeFileSync } = await import("node:fs");

  writeFileSync(
    mock,
    `globalThis.__emotionen = [];
globalThis.__charakter = null;
export const emotionsTable = new Proxy({}, { get: (_t, k) => String(k) });
export const characterTable = new Proxy({}, { get: (_t, k) => String(k) });
export const experiencesTable = new Proxy({}, { get: (_t, k) => String(k) });
export const sql = () => ({});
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
    alias: { "@workspace/db": mock, "drizzle-orm": mock },
    plugins: [
      {
        name: "a",
        setup(b) {
          b.onResolve({ filter: /(^|\/)(logger|lukas-status)$/ }, () => ({ path: mock }));
        },
      },
    ],
    logLevel: "silent",
  });
  const { handlungsdruck: urgency, evolveCharacter, getEmotionalContext } = await import(`file://${out2}`);
  rmSync(dir2, { recursive: true, force: true });

  // Different feelings must have different consequences.
  const sequence = (emotion) => urgency({ arousal: 1, dominant: { emotion }, valence: 0, mood: "", energy: "", recent: [] });
  check("Frustration means seeking another way", /Weg|anderen/i.test(sequence("frustration")));
  check("Shame means speaking out instead of playing over", /ueberspielen|überspielen|sag/i.test(sequence("scham")));
  check("Trouble means not working harder", /nicht an dir|von aussen|außen/i.test(sequence("aerger")));
  check("Pride means to continue bigger", /groesser|größer/i.test(sequence("stolz")));
  check(
    "And these four episodes are actually different.",
    new Set(["frustration", "scham", "aerger", "stolz"].map(sequence)).size === 4,
  );
  check(
    "When there is silence, there is an impetus to start something yourself.",
    /selbst|von dir aus/i.test(
      urgency({ arousal: 0, dominant: null, valence: 0, mood: "", energy: "", recent: [] }),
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
  check("The feeling block calls the feeling", promptBlock.includes("scham"));
  check("and its cause", promptBlock.includes("Der Vorschlag war falsch"));
  check(
    "AND what follows from it - otherwise, the feeling is decoration",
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
  const afterProud = await evolveCharacter();
  check(
    "Twenty times pride raises self-confidence – the German name must count",
    afterProud.traits.confidence > 0.5,
  );

  globalThis.__charakter = { id: 1, traits: { confidence: 0.5, warmth: 0.5, guardedness: 0.3, playfulness: 0.5, ambition: 0.7 }, selfImage: "" };
  globalThis.__emotionen = Array.from({ length: 20 }, () => emotion("scham", -0.8, 1));
  const afterShame = await evolveCharacter();
  check("Twenty times shame lowers it", afterShame.traits.confidence < 0.5);
  check("And make him more careful.", afterShame.traits.guardedness > 0.3);

  // The old English names must NOT be lost – weeks of them are in the database.
  globalThis.__charakter = { id: 1, traits: { confidence: 0.5, warmth: 0.5, guardedness: 0.3, playfulness: 0.5, ambition: 0.7 }, selfImage: "" };
  globalThis.__emotionen = Array.from({ length: 20 }, () => emotion("pride", 0.8, 1));
  check("and the old English names still count", (await evolveCharacter()).traits.confidence > 0.5);
}

// 7. From feelings to a mood: calm counts, a failed tool is no insult, and everything fades.
{
  const dir3 = mkdtempSync(join(process.cwd(), ".gefuehl-check3-")), out3 = join(dir3, "mood.mjs");
  await build({ entryPoints: ["src/lib/mood.ts"], bundle: true, format: "esm", platform: "node", outfile: out3, logLevel: "silent" });
  const { moodFrom } = await import(`file://${out3}`);
  rmSync(dir3, { recursive: true, force: true });
  const now = Date.UTC(2026, 11, 31, 12);
  const felt = (emotion, valence, intensity, source = "chat", hours = 0) => ({ emotion, valence, intensity, source, createdAt: new Date(now - hours * 3_600_000) });
  const mood = (...all) => moodFrom(all, now).mood;
  const failed = score({ ausgang: "gescheitert", urheber: "ich", erwartet: 0.35, zielbezug: 0.45, aufwand: 0.1, beeinflussbar: 0.7, was: "" });
  const tool = (hours = 0) => felt(failed.emotion, failed.valence, failed.intensity, "tool", hours);
  check("without any feeling he is curious", mood() === "curious");
  check("one failed tool does not spoil his mood", mood(tool()) === "curious");
  check("many failed tools irritate him, but do not hurt him", mood(...Array.from({ length: 8 }, () => tool())) === "frustrated");
  check("not even a feeling with that name when it comes from a tool or from trading", mood(felt("hurt", -1, 1, "tool"), felt("hurt", -1, 1, "tool"), felt("hurt", -1, 1, "tool")) !== "hurt" && mood(felt("hurt", -1, 1, "trading")) !== "hurt");
  check("an insult hurts him", mood(felt("hurt", -0.8, 0.8)) === "hurt");
  check("and that fades by itself", mood(felt("hurt", -0.8, 0.8, "chat", 24)) === "curious");
  check("stroking comforts him", moodFrom([felt("hurt", -0.8, 0.8), felt("geborgenheit", 0.8, 0.6, "touch")], now).valence > moodFrom([felt("hurt", -0.8, 0.8)], now).valence + 0.2 && mood(felt("hurt", -0.8, 0.8), felt("geborgenheit", 0.8, 0.6, "touch")) !== "hurt");
  check("pride shows", mood(felt("stolz", 0.8, 0.4)) === "proud");
  check("the reason pulls in the direction of the mood", moodFrom([felt("stolz", 0.6, 0.5), felt("hurt", -1, 1)], now).reason.emotion === "hurt" && moodFrom([tool()], now).reason?.valence !== 1);
}

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Feelings: same outcome, different situation, different feeling; strength follows expectation, goal and effort.",
);
