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
const mock = join(dir, "attrappe.mjs");

writeFileSync(
  mock,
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
    "@workspace/db": mock,
    "drizzle-orm": mock,
    "@workspace/integrations-openai-ai": mock,
  },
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

const { anlass: trigger, laufNotiert: recordRun, anlassZuruecksetzen: triggerReset } = await import(
  `file://${join(dir, "autonomy-trigger.mjs")}`
);
const { fitLukasContext, wechselndenTeilHinterVerlauf: changingPartHinterHistory } = await import(`file://${join(dir, "ai", "context-window.mjs")}`);
const { callLukasModel, verbrauchsUebersicht: usageOverview, markiereLetzteNachricht: markLastMessage } = await import(
  `file://${join(dir, "ai", "model-client.mjs")}`
);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

// Edelstein Strategie Fähigkeiten konzept ÷ — – • struktur kette Edelstein — • Strategie Wafer
// Edelmetall Fonds Wafer Edelmetall Fonds Fonds Fonds ≤
const quoteOff = (lines) => {
  const read = lines.reduce((n, z) => n + z.ausCache, 0);
  const whole = lines.reduce((n, z) => n + z.rein + z.ausCache + z.inCache, 0);
  return { gelesen: read, ganz: whole, prozent: whole > 0 ? Math.round((read / whole) * 100) : 0 };
};

const call = async (model, usage) => {
  globalThis.__usage = usage;
  await callLukasModel({
    route: { provider: "openai", model, profile: "general", reason: "test" },
    messages: [{ role: "user", content: "hallo" }],
  });
};

// OpenAI: input_tokens DISCLOSURE the 8,000 from the cache. The whole input is 10,000 — not 18,000,
// as the old calculation showed.
await call("test-openai", { input_tokens: 10000, output_tokens: 100, input_tokens_details: { cached_tokens: 8000 } });
{
  const line = usageOverview().find((z) => z.model === "test-openai");
  check("OpenAI: freshly paid entrance is 2,000", line.rein === 2000);
  check("OpenAI: 8,000 came out of the cache", line.ausCache === 8000);
  const q = quoteOff([line]);
  check("OpenAI: the whole entrance remains 10,000", q.ganz === 10000);
  check(`OpenAI: die Quote ist 80% (war ${q.prozent}%)`, q.prozent === 80);
}

// Missing or impossible receipts must never look like measured zero-cost calls.
for (const [model,usage] of [["invalid-empty",{}],["invalid-missing",{input_tokens:100}],["invalid-cache",{input_tokens:100,output_tokens:1,input_tokens_details:{cached_tokens:200}}]]) {
  await call(model,usage);
  check("Ungueltiger Nutzungsbeleg bleibt unbekannt: " + model, !usageOverview().some(z=>z.model===model));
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
  const line = usageOverview().find((z) => z.model === "test-anthropic");
  check("Anthropic: fresh entrance remains 2,000", line.rein === 2000);
  check("Anthropic: 8,000 from the cache", line.ausCache === 8000);
  const q = quoteOff([line]);
  check("Anthropic: same input, same number — 10,000", q.ganz === 10000);
  check(`Anthropic: dieselbe Quote wie bei OpenAI (war ${q.prozent}%)`, q.prozent === 80);
}
delete process.env.ANTHROPIC_API_KEY;

// Strategie Modell Strategie Edelstein Edelstein — — – – • •
process.env.LUKAS_CONTEXT_MAX_CHARS = "20000";
{
  const lang = (n, text) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `${text} ${i}`.padEnd(2000, ".") }));
  const messagesValue = [{ role: "system", content: "SEELE".padEnd(3000, "!") }, ...lang(40, "alt")];
  messagesValue.push({ role: "user", content: "DIE AKTUELLE FRAGE" });

  const truncated = fitLukasContext(messagesValue);
  check("It is cut at all", truncated.length < messagesValue.length);
  check(
    "der System-Prompt überlebt",
    truncated.some((m) => m.role === "system" && String(m.content).startsWith("SEELE")),
  );
  check(
    "die aktuelle Frage überlebt — sonst antwortet er auf die falsche",
    truncated[truncated.length - 1].content === "DIE AKTUELLE FRAGE",
  );
  check(
    "geschnitten wird am ALTEN Ende",
    !truncated.some((m) => String(m.content).startsWith("alt 0")),
  );
}
{
  const short = [
    { role: "system", content: "SEELE" },
    { role: "user", content: "hallo" },
  ];
  check("A short conversation remains untouched", fitLukasContext(short).length === 2);
}
delete process.env.LUKAS_CONTEXT_MAX_CHARS;


// Course gets its own budget, and the cache hits it
{
  delete process.env.LUKAS_CONTEXT_MAX_CHARS;
  delete process.env.LUKAS_CONTEXT_COMPLEX_MAX_CHARS;
  const soul = { role: "system", content: "SEELE".padEnd(24_000, "!") };
  const change = (n, sourceValue = 0) => Array.from({ length: n }, (_, i) => [
    { role: "user", content: `frage ${sourceValue + i}`.padEnd(1500, ".") },
    { role: "assistant", content: `antwort ${sourceValue + i}`.padEnd(1500, ".") },
  ]).flat();
  // 8 Change = about 25,000 characters progression, plus 24,000 system prompt.
  const eight = [soul, ...change(8), { role: "user", content: "und jetzt?" }];
  check(
    "ein langer System-Prompt frisst den Verlauf nicht mehr auf (alle 8 Wechsel bleiben)",
    fitLukasContext(eight).length === eight.length,
  );

  // Stepped cut: the beginning remains the same over several messages.
  const beginnings = [];
  for (let n = 14; n < 26; n++) {
    const packed = fitLukasContext([soul, ...change(n), { role: "user", content: "weiter so" }]);
    const firstUser = packed.find((m) => m.role === "user");
    beginnings.push(String(firstUser.content).split(".")[0]);
  }
  const switchDesInitial = beginnings.filter((a, i) => i > 0 && a !== beginnings[i - 1]).length;
  check(
    `der Schnitt springt in Stufen statt jede Nachricht (${switchDesInitial} Spruenge auf 12 Nachrichten)`,
    switchDesInitial > 0 && switchDesInitial <= 4,
  );
  for (let n = 14; n < 26; n++) {
    const packed = fitLukasContext([soul, ...change(n), { role: "user", content: "weiter so" }]);
    const history = packed.filter((m) => m.role !== "system").reduce((s, m) => s + String(m.content).length + 100, 0);
    if (history > 32_000 + 3100) { check(`die Stufe kuerzt nie zu wenig (n=${n}, ${history})`, false); break; }
  }

  // Alternating part behind the course.
  const T = "<<<T>>>";
  const buildValue = (stand) => [
    { role: "system", content: `KERN${T}STAND ${stand}` },
    { role: "user", content: "alt" }, { role: "assistant", content: "alte antwort" },
    { role: "user", content: "neu" },
    { role: "assistant", content: null, tool_calls: [{ id: "x", type: "function", function: { name: "lies", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "x", content: "ergebnis" },
    { role: "user", content: [{ type: "text", text: "Bild  [Werkzeugbild]" }] },
  ];
  const a = changingPartHinterHistory(buildValue("A"), T);
  const b = changingPartHinterHistory(buildValue("B"), T);
  const isNew = a.findIndex((m) => m.content === "neu");
  check("The core is at the forefront without a brand", a[0].content === "KERN");
  check("the status is directly before the current question", String(a[isNew - 1].content).includes("STAND A"));
  check("A tool image does not count as a new question", !String(a.at(-2).content).includes("STAND"));
  check(
    "alles vor dem Stand ist zwischen zwei Nachrichten byte-gleich (Cache trifft den Verlauf)",
    JSON.stringify(a.slice(0, isNew - 1)) === JSON.stringify(b.slice(0, isNew - 1)),
  );
  check("Without a brand, everything remains as it was", changingPartHinterHistory(buildValue("A").slice(1), T).length === 6);
  check("no brand remains in the text", !JSON.stringify(a).includes(T));

  // Anthropic: third cache mark on the last message, never on empty text.
  const messagesValue = [{ role: "user", content: [{ type: "text", text: "frage" }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: "r" }, { type: "text", text: "" }] }];
  markLastMessage(messagesValue);
  check("The last message carries the brand", messagesValue[1].content[0].cache_control?.type === "ephemeral");
  check("Empty text does not get a brand", !messagesValue[1].content[1].cache_control);
  check("Previous messages remain unmarked", !messagesValue[0].content[0].cache_control);
}

// 3rd Event Gate Strategie Strategie Strategie Strategie Strategie Strategie Modell Modell Modell Modell Edelstein Edelstein —
const D = (msBefore) => new Date(Date.now() - msBefore);
globalThis.__welt = {
  goals: [{ id: 1, status: "active", progress: "läuft", updatedAt: D(60000) }],
  approvals: [],
  meldungen: [],
  debug: [],
};
process.env.LUKAS_AUTONOMY_MIN_PAUSE_MIN = "180";
triggerReset();

check("After the start, it runs immediately", (await trigger()).starten === true);
await recordRun();

check("immediately afterwards and without change not again", (await trigger()).starten === false);

// Anna releases something — that MUST wake him up.
globalThis.__welt.approvals = [{ id: 5, status: "allowed" }];
let a = await trigger();
check("A permit wakes him up", a.starten === true);
check("And he knows why.", /bewegt/.test(a.grund));
await recordRun();
check("After that, rest again", (await trigger()).starten === false);

// Anna responds to a message.
globalThis.__welt.meldungen = [
  { id: 1, status: "erledigt", antwort: "Nimm meinen Account.", gelesen: false },
];
check("An answer from Anna wakes him up", (await trigger()).starten === true);
await recordRun();
check("The same answer does not wake him a second time", (await trigger()).starten === false);

// A target is moving.
globalThis.__welt.goals = [{ id: 1, status: "active", progress: "weiter", updatedAt: new Date() }];
check("A change in purpose awakens him.", (await trigger()).starten === true);
await recordRun();

// Mistakes are frequent – and indeed, different ones.
globalThis.__welt.debug = [
  { id: 1, scope: "tool:fetch_url", message: "getaddrinfo ENOTFOUND", createdAt: new Date() },
  { id: 2, scope: "chat", message: "Leere Antwort", createdAt: new Date() },
];
check("Two mistakes are not yet a cause", (await trigger()).starten === false);
globalThis.__welt.debug.push({
  id: 3, scope: "tool:browser_do", message: "Zeitüberschreitung", createdAt: new Date(),
});
const f = await trigger();
check("Three are one", f.starten === true);

/*
 * And the case that cost 4.2 million tokens for a whole day: the droplet is dead, EVERY tool reports
 * the same error, dozens of times. Before that, the threshold of three was broken at any given
 * moment — the idle brake was ineffective all day, every 30-minute cycle was running, and every run,
 * when it failed, created new mistakes for the next one, a back-up coupling that keeps itself alive.
 * Thirty times the same is ONE problem, no reason for thirty runs.
 */
await recordRun();
globalThis.__welt.debug = Array.from({ length: 30 }, (_, i) => ({
  id: 100 + i,
  scope: "tool:browse_page",
  message: "Der Droplet (1.2.3.4:22) antwortet nicht auf SSH — der Verbindungsaufbau lief in die Zeitüberschreitung.",
  createdAt: new Date(),
}));
const same = await trigger();
check(
  "30 Times the Same Mistake Is Not a Cause for 30 Runs",
  same.starten === false,
);

/*
 * And the second half of the same thing: a new start is not an event in Lukas's world, but one in
 * mine. After each deploy, it was empty, and "first run after launch" immediately triggered a full
 * agent run — in a day with a dozen deployments, a dozen additional runs. And because a run itself
 * changes goals and diary, the next regular bar was also run afterwards.
 */
globalThis.__welt.debug = [];
await recordRun();
check("After the run, a stand is stored", globalThis.__stand.length === 1);
{
  // The restart: the memory is empty, the database is not.
  triggerReset();
  const afterRestart = await trigger();
  check(
    "ein Neustart allein löst KEINEN Lauf mehr aus",
    afterRestart.starten === false,
  );
  check(
    "und der Grund nennt den Grundtakt statt 'erster Lauf'",
    /Grundtakt/.test(afterRestart.grund),
  );
}

/*
 * There's a time saved, but there's no worldview — that happens when the database wasn't readable
 * for a second, right after a run, and then you run, and that's intentional: something's wrong in
 * that situation anyway, and it's better to go one time than never again. Hold on, so that later
 * nobody considers this an oversight and "optimizes the way".
 */
globalThis.__stand = [{ id: 1, letzterLauf: new Date(), stand: null }];
triggerReset();
{
  const e = await trigger();
  check("without stored worldview is consciously run", e.starten === true);
}

// Never really walked: then of course.
globalThis.__stand = [];
triggerReset();
check("The very first time he runs immediately", (await trigger()).starten === true);
check("and standing at the bottom", /Fehler/.test(f.grund));
await recordRun();

// Basic tact: at some point it runs again without an occasion.
globalThis.__welt.debug = [];
process.env.LUKAS_AUTONOMY_MIN_PAUSE_MIN = "0.0001"; // ~6 ms
await new Promise((r) => setTimeout(r, 30));
const g = await trigger();
check("After the basic clock, he continues to work even without an occasion", g.starten === true);
check("And say it that way.", /Grundtakt/.test(g.grund));
delete process.env.LUKAS_AUTONOMY_MIN_PAUSE_MIN;

if (errorValue > 0) process.exit(1);
console.log(
  "OK — economy: Cache quota is right for both providers, only old things are shortened, the gate always lets events through.",
);
