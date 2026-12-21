// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check what happens when Lukas needs something from Anna in his own work. A message has a STATE —
 * it's open until Anna answers. There are three things on it that are all easy to break: 1. The
 * autonomous run starts again and again; without a lock, the same open question ends up in the tab
 * every run. After one day, that would be 48 identical entries, and then nobody reads it anymore. A
 * block that blocks everything would be the same as no message. 3. The answer must reach Lukas.
 * Otherwise, the tab is a dead end: he asks, Anna answers, and he never experiences it.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".melde-check-"));
const out = join(dir, "notify.mjs");

/*
 * A dummy with a real little table in memory, and a dummy that says "ok" just doesn't really have
 * the ability to check the state logic — and that's the contents of that.
 */
const mock = join(dir, "attrappe.mjs");
writeFileSync(
  mock,
  `globalThis.__tabelle ??= [];
globalThis.__id ??= 0;

export const notifications = { betreff: "betreff", status: "status", id: "id", gelesen: "gelesen", erledigtAt: "erledigtAt", createdAt: "createdAt" };

// Represent each condition as a row predicate.
// This table contains ordinary questions only. The PostgreSQL fixture
// automatic-notices.mjs exercises actual SMS and daily report bindings.
export const sql = { raw: () => (row) => row.automatic !== true };
export const eq = (feld, wert) => (z) => z[feld] === wert;
export const and = (...fns) => (z) => fns.every((f) => f(z));
export const desc = () => ({});
export const asc = () => ({});

const treffer = (bed) => globalThis.__tabelle.filter((z) => (bed ? bed(z) : true));

export const db = {
  insert: () => ({
    values: (v) => ({
      returning: async () => {
        const zeile = {
          id: ++globalThis.__id,
          antwort: null,
          gelesen: false,
          status: "offen",
          erledigtAt: null,
          createdAt: new Date(),
          ...v,
        };
        globalThis.__tabelle.push(zeile);
        return [zeile];
      },
    }),
  }),
  select: () => ({
    from: () => {
      const bau = (bed) => ({
        where: (b) => bau(b),
        orderBy: () => bau(bed),
        limit: async () => treffer(bed),
        then: (r) => Promise.resolve(treffer(bed)).then(r),
      });
      return bau(null);
    },
  }),
  update: () => ({
    set: (werte) => ({
      where: (bed) => ({
        returning: async () => {
          const zeilen = treffer(bed);
          for (const z of zeilen) Object.assign(z, werte);
          return zeilen;
        },
        then: (r) => {
          const zeilen = treffer(bed);
          for (const z of zeilen) Object.assign(z, werte);
          return Promise.resolve(zeilen).then(r);
        },
      }),
    }),
  }),
};

export const logger = { info() {}, warn() {}, error() {} };
`,
);

await build({
  entryPoints: ["src/lib/notify.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock }));
      },
    },
  ],
  logLevel: "silent",
});

const { meldeDichBeimBetreiber: reportYouDuringOperator, beantworteMeldung: answerNotice, neueAntworten: newAnswers, offeneAnzahl: pendingCount } = await import(
  `file://${out}`
);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

// The first message lands in the tab and is open.
const first = await reportYouDuringOperator({
  betreff: "Higgsfield-Zugang fehlt",
  text: "Ich komme an die Projektseite nicht ran, dort ist eine Anmeldung nötig.",
});
check("the message is created", globalThis.__tabelle.length === 1);
check("and is open", globalThis.__tabelle[0].status === "offen");
check("The number of open voices", (await pendingCount()) === 1);
check("He knows where she is.", first.includes("Meldungen"));
check("and that he should continue working", first.includes("weiter"));

// The same thing again, as long as it is open: nothing new.
const second = await reportYouDuringOperator({
  betreff: "Higgsfield-Zugang fehlt",
  text: "Immer noch das gleiche Problem.",
});
check("No second report on the same matter", globalThis.__tabelle.length === 1);
check("And he learns why not", second.includes("schon offen"));

// Another thing must get through immediately.
await reportYouDuringOperator({
  betreff: "Sollen die alten Moltbook-Einträge weg?",
  text: "Sie machen die Übersicht unlesbar.",
});
check("Another thing comes through", globalThis.__tabelle.length === 2);
check("Then two are open", (await pendingCount()) === 2);

// Anna answers — the message is done.
await answerNotice(1, "Nimm meinen Higgsfield-Account, Zugang liegt im Passwortmanager.");
check("the message is completed", globalThis.__tabelle[0].status === "erledigt");
check("Only one more open", (await pendingCount()) === 1);

// And the answer comes to Lukas — exactly ONCE.
const answer = await newAnswers();
check("The answer reaches him", answer.includes("Passwortmanager"));
check("with the subject of this", answer.includes("Higgsfield-Zugang fehlt"));
check("and his original question", answer.includes("Anmeldung nötig"));

const again = await newAnswers();
check("Not again the second time", again === "");

// If the matter is done, he may report it again – it could still pinch.
await reportYouDuringOperator({ betreff: "Higgsfield-Zugang fehlt", text: "Der Zugang geht nicht." });
check("after reply, a new message is possible", globalThis.__tabelle.length === 3);

// Without content, there is no message.
for (const leer of [
  { betreff: "", text: "irgendwas" },
  { betreff: "irgendwas", text: "" },
  { betreff: "   ", text: "   " },
]) {
  let thrown = false;
  try {
    await reportYouDuringOperator(leer);
  } catch {
    thrown = true;
  }
  check(`leere Meldung wird abgelehnt (${JSON.stringify(leer)})`, thrown);
}
check("and nothing was created", globalThis.__tabelle.length === 3);

if (errorValue > 0) process.exit(1);
console.log("OK — messages: no double, other things come through, answers reach Lukas.");
