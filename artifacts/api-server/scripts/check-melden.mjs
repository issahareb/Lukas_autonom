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
const out = join(dir, "melden.mjs");

/*
 * A dummy with a real little table in memory, and a dummy that says "ok" just doesn't really have
 * the ability to check the state logic — and that's the contents of that.
 */
const attrappe = join(dir, "attrappe.mjs");
writeFileSync(
  attrappe,
  `globalThis.__tabelle ??= [];
globalThis.__id ??= 0;

export const meldungen = { betreff: "betreff", status: "status", id: "id", gelesen: "gelesen", erledigtAt: "erledigtAt", createdAt: "createdAt" };

// Bedingungen werden als Funktion ueber eine Zeile abgebildet.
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
  entryPoints: ["src/lib/melden.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe }));
      },
    },
  ],
  logLevel: "silent",
});

const { meldeDichBeimBetreiber, beantworteMeldung, neueAntworten, offeneAnzahl } = await import(
  `file://${out}`
);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

// The first message lands in the tab and is open.
const erste = await meldeDichBeimBetreiber({
  betreff: "Higgsfield-Zugang fehlt",
  text: "Ich komme an die Projektseite nicht ran, dort ist eine Anmeldung nötig.",
});
pruefe("the message is created", globalThis.__tabelle.length === 1);
pruefe("and is open", globalThis.__tabelle[0].status === "offen");
pruefe("The number of open voices", (await offeneAnzahl()) === 1);
pruefe("He knows where she is.", erste.includes("Meldungen"));
pruefe("and that he should continue working", erste.includes("weiter"));

// The same thing again, as long as it is open: nothing new.
const zweite = await meldeDichBeimBetreiber({
  betreff: "Higgsfield-Zugang fehlt",
  text: "Immer noch das gleiche Problem.",
});
pruefe("No second report on the same matter", globalThis.__tabelle.length === 1);
pruefe("And he learns why not", zweite.includes("schon offen"));

// Another thing must get through immediately.
await meldeDichBeimBetreiber({
  betreff: "Sollen die alten Moltbook-Einträge weg?",
  text: "Sie machen die Übersicht unlesbar.",
});
pruefe("Another thing comes through", globalThis.__tabelle.length === 2);
pruefe("Then two are open", (await offeneAnzahl()) === 2);

// Anna answers — the message is done.
await beantworteMeldung(1, "Nimm meinen Higgsfield-Account, Zugang liegt im Passwortmanager.");
pruefe("the message is completed", globalThis.__tabelle[0].status === "erledigt");
pruefe("Only one more open", (await offeneAnzahl()) === 1);

// And the answer comes to Luke — exactly ONCE.
const antwort = await neueAntworten();
pruefe("The answer reaches him", antwort.includes("Passwortmanager"));
pruefe("with the subject of this", antwort.includes("Higgsfield-Zugang fehlt"));
pruefe("and his original question", antwort.includes("Anmeldung nötig"));

const nochmal = await neueAntworten();
pruefe("Not again the second time", nochmal === "");

// If the matter is done, he may report it again – it could still pinch.
await meldeDichBeimBetreiber({ betreff: "Higgsfield-Zugang fehlt", text: "Der Zugang geht nicht." });
pruefe("after reply, a new message is possible", globalThis.__tabelle.length === 3);

// Without content, there is no message.
for (const leer of [
  { betreff: "", text: "irgendwas" },
  { betreff: "irgendwas", text: "" },
  { betreff: "   ", text: "   " },
]) {
  let geworfen = false;
  try {
    await meldeDichBeimBetreiber(leer);
  } catch {
    geworfen = true;
  }
  pruefe(`leere Meldung wird abgelehnt (${JSON.stringify(leer)})`, geworfen);
}
pruefe("and nothing was created", globalThis.__tabelle.length === 3);

if (fehler > 0) process.exit(1);
console.log("OK — messages: no double, other things come through, answers reach Lukas.");
