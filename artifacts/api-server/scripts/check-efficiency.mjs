// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the three places where savings are made — and the opposite direction where savings is
 * damaged. 1 The cache bill. OpenAI counts cached tokens IN the entrance, Anthropic DANEBEN. If you
 * treat it the same, you get a quota that's wrong — and then you decide on costs with a contrived
 * number. That's what it said. You can only shorten what is ALT: the latest news and the system
 * prompt must survive, otherwise it will answer the wrong question. It is supposed to cancel the run
 * if nothing has moved – but never if Anna has released something or responded, and never
 * permanently (basic time).
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".spar-check-"));
const attrappe = join(dir, "attrappe.mjs");

writeFileSync(
  attrappe,
  `const t = (name) => ({ __name: name });
export const goalsTable = t("goals");
export const approvals = t("approvals");
export const meldungen = t("meldungen");
export const debugLogTable = t("debug");
export const eq = () => () => true;
export const inArray = () => () => true;
export const gte = (_f, wert) => (z) => new Date(z.createdAt).getTime() >= new Date(wert).getTime();
export const logger = { info() {}, warn() {}, error() {}, debug() {} };
export const tageskostenTable = new Proxy({}, { get: (_t, k) => String(k) });
export const sql = () => ({});
export const desc = () => ({});

/*
 * Der gespeicherte Autonomie-Stand. Er ist der Kern der Aenderung: die
 * Leerlaufbremse lag vorher im Arbeitsspeicher und war nach jedem Neustart
 * leer — ein Deploy loeste damit sofort einen vollen Agentenlauf aus.
 */
globalThis.__stand = [];
export const autonomieStandTable = t("stand");

// Ein OpenAI-SDK, das nur das tut, was model-client davon braucht: antworten
// und dabei eine Verbrauchsmeldung mitgeben.
globalThis.__usage = {};
export const openai = {
  responses: {
    create: async () => ({ output: [], output_text: "ok", usage: globalThis.__usage }),
  },
};
globalThis.__welt = { goals: [], approvals: [], meldungen: [], debug: [] };
export const db = {
  /* Tabellenbewusst: die Tageskosten schreiben ebenfalls, und sie duerfen den
     Autonomie-Stand nicht mitbefuellen. Genau das hat dieser Test beim ersten
     Anlauf getan und eine falsche Zahl geprueft. */
  insert: (tab) => ({ values: async (v) => {
    if (tab && tab.__name === "stand") globalThis.__stand.push({ id: 1, ...v });
  } }),
  update: () => ({ set: (w) => ({ where: async () => {
    if (globalThis.__stand[0]) Object.assign(globalThis.__stand[0], w);
  } }) }),
  select: () => ({
    from: (tab) => {
      const alle = tab.__name === "stand" ? globalThis.__stand : (globalThis.__welt[tab.__name] ?? []);
      const bau = (bed) => ({
        where: (b) => bau(b),
        orderBy: () => bau(bed),
        limit: async () => alle.filter((z) => (bed ? bed(z) : true)),
        then: (r) => Promise.resolve(alle.filter((z) => (bed ? bed(z) : true))).then(r),
      });
      return bau(null);
    },
  }),
};
`,
);

await build({
  entryPoints: ["src/lib/autonomy-trigger.ts", "src/lib/ai/context-window.ts", "src/lib/ai/model-client.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outdir: dir,
  outExtension: { ".js": ".mjs" },
  alias: {
    "@workspace/db": attrappe,
    "drizzle-orm": attrappe,
    "@workspace/integrations-openai-ai": attrappe,
  },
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

const { anlass, laufNotiert, anlassZuruecksetzen } = await import(
  `file://${join(dir, "autonomy-trigger.mjs")}`
);
const { fitLukasContext, wechselndenTeilHinterVerlauf } = await import(`file://${join(dir, "ai", "context-window.mjs")}`);
const { callLukasModel, verbrauchsUebersicht, markiereLetzteNachricht } = await import(
  `file://${join(dir, "ai", "model-client.mjs")}`
);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

// Edelstein Strategie Fähigkeiten konzept ÷ — – • struktur kette Edelstein — • Strategie Wafer
// Edelmetall Fonds Wafer Edelmetall Fonds Fonds Fonds ≤
const quoteAus = (zeilen) => {
  const gelesen = zeilen.reduce((n, z) => n + z.ausCache, 0);
  const ganz = zeilen.reduce((n, z) => n + z.rein + z.ausCache + z.inCache, 0);
  return { gelesen, ganz, prozent: ganz > 0 ? Math.round((gelesen / ganz) * 100) : 0 };
};

const ruf = async (model, usage) => {
  globalThis.__usage = usage;
  await callLukasModel({
    route: { provider: "openai", model, profile: "general", reason: "test" },
    messages: [{ role: "user", content: "hallo" }],
  });
};

// OpenAI: input_tokens DISCLOSURE the 8,000 from the cache. The whole input is 10,000 — not 18,000,
// as the old calculation showed.
await ruf("test-openai", { input_tokens: 10000, output_tokens: 100, input_tokens_details: { cached_tokens: 8000 } });
{
  const zeile = verbrauchsUebersicht().find((z) => z.model === "test-openai");
  pruefe("OpenAI: freshly paid entrance is 2,000", zeile.rein === 2000);
  pruefe("OpenAI: 8,000 came out of the cache", zeile.ausCache === 8000);
  const q = quoteAus([zeile]);
  pruefe("OpenAI: the whole entrance remains 10,000", q.ganz === 10000);
  pruefe(`OpenAI: die Quote ist 80% (war ${q.prozent}%)`, q.prozent === 80);
}

// Missing or impossible receipts must never look like measured zero-cost calls.
for (const [model,usage] of [["invalid-empty",{}],["invalid-missing",{input_tokens:100}],["invalid-cache",{input_tokens:100,output_tokens:1,input_tokens_details:{cached_tokens:200}}]]) {
  await ruf(model,usage);
  pruefe("Ungueltiger Nutzungsbeleg bleibt unbekannt: " + model, !verbrauchsUebersicht().some(z=>z.model===model));
}

// Anthropic reports the same situation differently: 2,000 fresh, 8,000 next to it.
globalThis.__usage = {};
globalThis.fetch = async () =>
  new Response(
    JSON.stringify({
      content: [{ type: "text", text: "ok" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 2000, output_tokens: 100, cache_read_input_tokens: 8000, cache_creation_input_tokens: 0 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
process.env.ANTHROPIC_API_KEY = "test";
await callLukasModel({
  route: { provider: "anthropic", model: "test-anthropic", profile: "general", reason: "test" },
  messages: [{ role: "user", content: "hallo" }],
});
{
  const zeile = verbrauchsUebersicht().find((z) => z.model === "test-anthropic");
  pruefe("Anthropic: fresh entrance remains 2,000", zeile.rein === 2000);
  pruefe("Anthropic: 8,000 from the cache", zeile.ausCache === 8000);
  const q = quoteAus([zeile]);
  pruefe("Anthropic: same input, same number — 10,000", q.ganz === 10000);
  pruefe(`Anthropic: dieselbe Quote wie bei OpenAI (war ${q.prozent}%)`, q.prozent === 80);
}
delete process.env.ANTHROPIC_API_KEY;

// Strategie Modell Strategie Edelstein Edelstein — — – – • •
process.env.LUKAS_CONTEXT_MAX_CHARS = "20000";
{
  const lang = (n, text) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `${text} ${i}`.padEnd(2000, ".") }));
  const nachrichten = [{ role: "system", content: "SEELE".padEnd(3000, "!") }, ...lang(40, "alt")];
  nachrichten.push({ role: "user", content: "DIE AKTUELLE FRAGE" });

  const gekuerzt = fitLukasContext(nachrichten);
  pruefe("It is cut at all", gekuerzt.length < nachrichten.length);
  pruefe(
    "der System-Prompt überlebt",
    gekuerzt.some((m) => m.role === "system" && String(m.content).startsWith("SEELE")),
  );
  pruefe(
    "die aktuelle Frage überlebt — sonst antwortet er auf die falsche",
    gekuerzt[gekuerzt.length - 1].content === "DIE AKTUELLE FRAGE",
  );
  pruefe(
    "geschnitten wird am ALTEN Ende",
    !gekuerzt.some((m) => String(m.content).startsWith("alt 0")),
  );
}
{
  const kurz = [
    { role: "system", content: "SEELE" },
    { role: "user", content: "hallo" },
  ];
  pruefe("A short conversation remains untouched", fitLukasContext(kurz).length === 2);
}
delete process.env.LUKAS_CONTEXT_MAX_CHARS;


// Course gets its own budget, and the cache hits it
{
  delete process.env.LUKAS_CONTEXT_MAX_CHARS;
  delete process.env.LUKAS_CONTEXT_COMPLEX_MAX_CHARS;
  const seele = { role: "system", content: "SEELE".padEnd(24_000, "!") };
  const wechsel = (n, von = 0) => Array.from({ length: n }, (_, i) => [
    { role: "user", content: `frage ${von + i}`.padEnd(1500, ".") },
    { role: "assistant", content: `antwort ${von + i}`.padEnd(1500, ".") },
  ]).flat();
  // 8 Change = about 25,000 characters progression, plus 24,000 system prompt.
  const acht = [seele, ...wechsel(8), { role: "user", content: "und jetzt?" }];
  pruefe(
    "ein langer System-Prompt frisst den Verlauf nicht mehr auf (alle 8 Wechsel bleiben)",
    fitLukasContext(acht).length === acht.length,
  );

  // Stepped cut: the beginning remains the same over several messages.
  const anfaenge = [];
  for (let n = 14; n < 26; n++) {
    const packed = fitLukasContext([seele, ...wechsel(n), { role: "user", content: "weiter so" }]);
    const ersterNutzer = packed.find((m) => m.role === "user");
    anfaenge.push(String(ersterNutzer.content).split(".")[0]);
  }
  const wechselDesAnfangs = anfaenge.filter((a, i) => i > 0 && a !== anfaenge[i - 1]).length;
  pruefe(
    `der Schnitt springt in Stufen statt jede Nachricht (${wechselDesAnfangs} Spruenge auf 12 Nachrichten)`,
    wechselDesAnfangs > 0 && wechselDesAnfangs <= 4,
  );
  for (let n = 14; n < 26; n++) {
    const packed = fitLukasContext([seele, ...wechsel(n), { role: "user", content: "weiter so" }]);
    const verlauf = packed.filter((m) => m.role !== "system").reduce((s, m) => s + String(m.content).length + 100, 0);
    if (verlauf > 32_000 + 3100) { pruefe(`die Stufe kuerzt nie zu wenig (n=${n}, ${verlauf})`, false); break; }
  }

  // Alternating part behind the course.
  const T = "<<<T>>>";
  const bau = (stand) => [
    { role: "system", content: `KERN${T}STAND ${stand}` },
    { role: "user", content: "alt" }, { role: "assistant", content: "alte antwort" },
    { role: "user", content: "neu" },
    { role: "assistant", content: null, tool_calls: [{ id: "x", type: "function", function: { name: "lies", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "x", content: "ergebnis" },
    { role: "user", content: [{ type: "text", text: "Bild  [Werkzeugbild]" }] },
  ];
  const a = wechselndenTeilHinterVerlauf(bau("A"), T);
  const b = wechselndenTeilHinterVerlauf(bau("B"), T);
  const istNeu = a.findIndex((m) => m.content === "neu");
  pruefe("The core is at the forefront without a brand", a[0].content === "KERN");
  pruefe("the status is directly before the current question", String(a[istNeu - 1].content).includes("STAND A"));
  pruefe("A tool image does not count as a new question", !String(a.at(-2).content).includes("STAND"));
  pruefe(
    "alles vor dem Stand ist zwischen zwei Nachrichten byte-gleich (Cache trifft den Verlauf)",
    JSON.stringify(a.slice(0, istNeu - 1)) === JSON.stringify(b.slice(0, istNeu - 1)),
  );
  pruefe("Without a brand, everything remains as it was", wechselndenTeilHinterVerlauf(bau("A").slice(1), T).length === 6);
  pruefe("no brand remains in the text", !JSON.stringify(a).includes(T));

  // Anthropic: third cache mark on the last message, never on empty text.
  const nachrichten = [{ role: "user", content: [{ type: "text", text: "frage" }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: "r" }, { type: "text", text: "" }] }];
  markiereLetzteNachricht(nachrichten);
  pruefe("The last message carries the brand", nachrichten[1].content[0].cache_control?.type === "ephemeral");
  pruefe("Empty text does not get a brand", !nachrichten[1].content[1].cache_control);
  pruefe("Previous messages remain unmarked", !nachrichten[0].content[0].cache_control);
}

// 3rd Event Gate Strategie Strategie Strategie Strategie Strategie Strategie Modell Modell Modell Modell Edelstein Edelstein —
const D = (msVorher) => new Date(Date.now() - msVorher);
globalThis.__welt = {
  goals: [{ id: 1, status: "active", progress: "läuft", updatedAt: D(60000) }],
  approvals: [],
  meldungen: [],
  debug: [],
};
process.env.LUKAS_AUTONOMY_MIN_PAUSE_MIN = "180";
anlassZuruecksetzen();

pruefe("After the start, it runs immediately", (await anlass()).starten === true);
await laufNotiert();

pruefe("immediately afterwards and without change not again", (await anlass()).starten === false);

// Anna releases something — that MUST wake him up.
globalThis.__welt.approvals = [{ id: 5, status: "allowed" }];
let a = await anlass();
pruefe("A permit wakes him up", a.starten === true);
pruefe("And he knows why.", /bewegt/.test(a.grund));
await laufNotiert();
pruefe("After that, rest again", (await anlass()).starten === false);

// Anna responds to a message.
globalThis.__welt.meldungen = [
  { id: 1, status: "erledigt", antwort: "Nimm meinen Account.", gelesen: false },
];
pruefe("An answer from Anna wakes him up", (await anlass()).starten === true);
await laufNotiert();
pruefe("The same answer does not wake him a second time", (await anlass()).starten === false);

// A target is moving.
globalThis.__welt.goals = [{ id: 1, status: "active", progress: "weiter", updatedAt: new Date() }];
pruefe("A change in purpose awakens him.", (await anlass()).starten === true);
await laufNotiert();

// Mistakes are frequent – and indeed, different ones.
globalThis.__welt.debug = [
  { id: 1, scope: "tool:fetch_url", message: "getaddrinfo ENOTFOUND", createdAt: new Date() },
  { id: 2, scope: "chat", message: "Leere Antwort", createdAt: new Date() },
];
pruefe("Two mistakes are not yet a cause", (await anlass()).starten === false);
globalThis.__welt.debug.push({
  id: 3, scope: "tool:browser_do", message: "Zeitüberschreitung", createdAt: new Date(),
});
const f = await anlass();
pruefe("Three are one", f.starten === true);

/*
 * And the case that cost 4.2 million tokens for a whole day: the droplet is dead, EVERY tool reports
 * the same error, dozens of times. Before that, the threshold of three was broken at any given
 * moment — the idle brake was ineffective all day, every 30-minute cycle was running, and every run,
 * when it failed, created new mistakes for the next one, a back-up coupling that keeps itself alive.
 * Thirty times the same is ONE problem, no reason for thirty runs.
 */
await laufNotiert();
globalThis.__welt.debug = Array.from({ length: 30 }, (_, i) => ({
  id: 100 + i,
  scope: "tool:browse_page",
  message: "Der Droplet (1.2.3.4:22) antwortet nicht auf SSH — der Verbindungsaufbau lief in die Zeitüberschreitung.",
  createdAt: new Date(),
}));
const gleiche = await anlass();
pruefe(
  "30 Times the Same Mistake Is Not a Cause for 30 Runs",
  gleiche.starten === false,
);

/*
 * And the second half of the same thing: a new start is not an event in Luke's world, but one in
 * mine. After each deploy, it was empty, and "first run after launch" immediately triggered a full
 * agent run — in a day with a dozen deployments, a dozen additional runs. And because a run itself
 * changes goals and diary, the next regular bar was also run afterwards.
 */
globalThis.__welt.debug = [];
await laufNotiert();
pruefe("After the run, a stand is stored", globalThis.__stand.length === 1);
{
  // The restart: the memory is empty, the database is not.
  anlassZuruecksetzen();
  const nachNeustart = await anlass();
  pruefe(
    "ein Neustart allein löst KEINEN Lauf mehr aus",
    nachNeustart.starten === false,
  );
  pruefe(
    "und der Grund nennt den Grundtakt statt 'erster Lauf'",
    /Grundtakt/.test(nachNeustart.grund),
  );
}

/*
 * There's a time saved, but there's no worldview — that happens when the database wasn't readable
 * for a second, right after a run, and then you run, and that's intentional: something's wrong in
 * that situation anyway, and it's better to go one time than never again. Hold on, so that later
 * nobody considers this an oversight and "optimizes the way".
 */
globalThis.__stand = [{ id: 1, letzterLauf: new Date(), stand: null }];
anlassZuruecksetzen();
{
  const e = await anlass();
  pruefe("without stored worldview is consciously run", e.starten === true);
}

// Never really walked: then of course.
globalThis.__stand = [];
anlassZuruecksetzen();
pruefe("The very first time he runs immediately", (await anlass()).starten === true);
pruefe("and standing at the bottom", /Fehler/.test(f.grund));
await laufNotiert();

// Basic tact: at some point it runs again without an occasion.
globalThis.__welt.debug = [];
process.env.LUKAS_AUTONOMY_MIN_PAUSE_MIN = "0.0001"; // ~6 ms
await new Promise((r) => setTimeout(r, 30));
const g = await anlass();
pruefe("After the basic clock, he continues to work even without an occasion", g.starten === true);
pruefe("And say it that way.", /Grundtakt/.test(g.grund));
delete process.env.LUKAS_AUTONOMY_MIN_PAUSE_MIN;

if (fehler > 0) process.exit(1);
console.log(
  "OK — economy: Cache quota is right for both providers, only old things are shortened, the gate always lets events through.",
);
