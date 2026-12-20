// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Prueft, dass github_read_path mehrere Dateien in EINEM Aufruf liest.
 *
 * Anlass: Das Werkzeug las genau eine Datei pro Aufruf. Ein Repo zu verstehen
 * heisst aber, ein Dutzend Dateien anzusehen — und jede einzelne kostete eine
 * volle Runde durch das Modell, also den kompletten Prompt noch einmal.
 * Zwoelf Dateien waren damit zwoelf Prompts, nicht zwoelf Dateiabrufe.
 *
 * Drei Dinge muessen stimmen, und jedes davon faellt sonst still aus:
 *   1. Ein einzelner Pfad muss weiter funktionieren (alte Aufrufform).
 *   2. Mehrere Pfade teilen sich EIN Textbudget — sonst verschiebt das
 *      Buendeln die Kosten nur vom Prompt in das Ergebnis.
 *   3. Ein kaputter Pfad darf die anderen nicht mitreissen.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".ghbuendel-check-"));
const out = join(dir, "tools.mjs");
const attrappe = join(dir, "attrappe.mjs");

writeFileSync(
  attrappe,
  `
export const db = new Proxy({}, { get: () => () => ({}) });
export const memoriesTable = {}; export const goalsTable = {}; export const diaryTable = {};
export const eq = () => ({});
export const and = () => ({});
export const isNull = () => ({});
export const logger = { warn() {}, info() {}, error() {} };

// Das Policy-Gate laesst hier alles durch; geprueft wird das Lesen, nicht die Freigabe.
export const checkPolicy = async (name, input, conversationId, rawUserMessage) => { globalThis.__policyCalls ??= []; globalThis.__policyCalls.push({name, input, conversationId, rawUserMessage}); return globalThis.__deny === name ? {allow: false, message: "test denied"} : {allow: true}; };
// policyHinweis haengt jedem Werkzeug an, was die Policy dazu sagt — hier ohne
// Belang, muss es aber geben, sonst laesst sich lukas-tools nicht buendeln.
export const policyHinweis = () => "";
export const markiereFremdinhalt = () => {};
// Not-Stopp aus, Aktionsbuch durchgereicht: geprueft wird hier das Lesen.
export const riskFor = () => "R0";
export const notstoppAktiv = () => false;
export const notstoppMeldung = (name) => "stopp " + name;
export const brauchtAktionsbuch = () => false;
export const mitAktionsbuch = (_n, _i, _c, arbeit) => arbeit();
// Der Netzschutz prueft Ziele gegen interne Adressen — hier ohne Belang, aber
// lukas-tools importiert ihn.
export const sicherFetch = (url, init) => fetch(url, init);
export const pruefeZiel = async (url) => new URL(url);
export const sendeSms = async () => ({ ok: true, status: "SUCCESS", nummer: "+49", segmente: 1 });
export const bedienePage = async () => ({ ok: true, url: "", titel: "", schritte: [], felder: [], text: "" });
export const merkeBild = () => {};
export const bildschirmfotoErlaubt = () => true;
export const merkeZielArbeit = async () => {};
export const zielBilanz = async () => ({ arbeitsgaenge: 0 });
export const bilanzZeile = () => "";
export const setMcpRiskTiers = () => {};
// Webseitenlesen liegt in web-lesen; fuer das Buendel genuegen Stellvertreter.
export const fetchUrl = async () => "";
export const browsePage = async () => "";

// Die eine Stelle, die der Test steuert: was GitHub antwortet.
export const githubRequest = async (pfad) => globalThis.__gh(pfad);
export const resolveGithubOwner = async (repo) => ({ owner: "anna", repo });
export const ownRepoRef = () => null;

export const MCP_TOOL_PREFIX = "mcp__";
export const activeServers = async () => [];
export const callMcpTool = async () => "";
export const ordneMcpWerkzeuge = (t) => t;
export const setLukasStatus = async () => {};
export const recordEmotion = async () => {};
export const queryRows = async () => [];
export const searchEmails = async () => []; export const readEmail = async () => "";
export const sendEmail = async () => "";
/* Die Versandsperre reicht hier durch: sie hat einen eigenen Test, und hier
   geht es um das GitHub-Buendel, nicht um Idempotenz. */
export const nurEinmal = async (art, schluessel, arbeit) => ({ wiederholung: false, ergebnis: await arbeit() });
/* Zugangsdaten gibt es in diesem Test nicht — browser_do wird hier nicht
   gefahren, und der Tresor hat seinen eigenen Test. */
export const zugangFuer = async () => ({});
export const fingerabdruck = (...teile) => teile.map(String).join("|");
export const executeCommand = async () => ""; export const resetSandbox = async () => "";
export const executeOnHost = async () => "";
export const renderPage = async () => "";
export const webSearch = async () => "";
export const createProposal = async () => ({});
export const runSubagent = async () => ""; export const subagentUebersicht = async () => "";
export const createSubagent = async () => ""; export const fixError = async () => "";
export const meldeDichBeimBetreiber = async () => "";
export const starteAnruf = async (...args) => { globalThis.__phoneArgs = args; return "mock call"; };
export const telefonStatus = async input => { globalThis.__phoneStatusArgs = input; return "mock phone status"; };
export const telefonKontakte = async () => "mock contacts";
export const fehlerGruppen = async () => [];
export const verbrauchsUebersicht = () => [];
`,
);

await build({
  stdin: { contents: 'export { executeLukasTool, allLukasTools } from "./src/lib/lukas-tools"; export { withResultStore } from "./src/lib/ai/ergebnis-ablage";',
    loader: "ts", resolveDir: process.cwd() },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  external: ["openai"],
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        // Keep pure dispatcher dependencies real. Mock network, policy and persistence.
        const local = new Set([
          "./werkzeug-auswahl", "./lukas-tools-katalog", "./lese-cache",
          "./workspace-safety", "./workspace-calendar", "./workspace-tools",
        ]);
        b.onResolve({ filter: /^\.\// }, (args) =>
          args.importer.endsWith("lukas-tools.ts") && !local.has(args.path) ? { path: attrappe } : undefined,
        );
      },
    },
  ],
});

const { executeLukasTool, allLukasTools, withResultStore } = await import(out);
const historyFilter = { suche: "11880", richtung: "eingehend", limit: 20, offset: 10 };
assert.equal(await executeLukasTool("telefon_status", historyFilter), "mock phone status");
assert.deepEqual(globalThis.__phoneStatusArgs, historyFilter, "History filters reach the phone reader through the real dispatcher");
delete globalThis.__phoneStatusArgs;

let fehler = 0;
const pruefe = (bedingung, text) => {
  if (!bedingung) {
    console.error("FEHLER — " + text);
    fehler++;
  }
};

// GitHub-Attrappe: jede Datei liefert 40.000 Zeichen, damit das Budget greift.
const datei = (name) => ({ type: "file", encoding: "utf-8", content: `${name}:` + "x".repeat(40000) });
let abrufe = [];
globalThis.__gh = async (pfad) => {
  abrufe.push(pfad);
  if (pfad.includes("kaputt")) throw new Error("GitHub API 404: Not Found");
  return datei(pfad);
};

// The same read can arrive via either schema. Every call, including a cache
// hit, must have its own authorization decision. No real network is used.
await withResultStore(async () => {
  const request = {repo:"demo",path:"one.md"};
  const start = () => executeLukasTool("github_read_path",request);
  const discovered = () => executeLukasTool("mcp_call",{tool:"github_read_path",args:request});
  const before = globalThis.__policyCalls.length;
  const [a,b] = await Promise.all([start(),discovered()]);
  assert.equal(a,b);
  assert.equal(abrufe.length,1);
  assert.equal(globalThis.__policyCalls.length,before+2);
  globalThis.__deny = "github_read_path";
  try {
    assert.equal(await discovered(),"test denied");
    assert.equal(globalThis.__policyCalls.length,before+3);
  } finally { delete globalThis.__deny; }
  assert.equal(await start(),a);
  assert.equal(abrufe.length,1);
  assert.equal(globalThis.__policyCalls.length,before+4);
});
console.log("PASS one shared read, four distinct authorization checks, denial honored");

// ── 1. Einzelner Pfad, alte Aufrufform ─────────────────────────────────────
abrufe = [];
const einzeln = await executeLukasTool("github_read_path", { repo: "lukas", path: "src/a.ts" });
pruefe(abrufe.length === 1, `Ein Pfad = ein Abruf, waren: ${abrufe.length}`);
pruefe(einzeln.includes("[... gekürzt]"), "Eine grosse Datei muss weiterhin gekuerzt werden");
const einzelLaenge = einzeln.length;

// ── 2. Mehrere Pfade in einem Aufruf ───────────────────────────────────────
abrufe = [];
const viele = await executeLukasTool("github_read_path", {
  repo: "lukas",
  paths: ["src/a.ts", "src/b.ts", "src/c.ts"],
});
pruefe(abrufe.length === 3, `Drei Pfade = drei Abrufe in EINEM Werkzeugaufruf, waren: ${abrufe.length}`);
for (const p of ["src/a.ts", "src/b.ts", "src/c.ts"]) {
  pruefe(viele.includes(p), `Der Inhalt von ${p} muss im Ergebnis stehen`);
}
pruefe(
  viele.length < einzelLaenge * 2,
  `Drei Dateien duerfen nicht dreimal so viel Text liefern — sonst wandert die Last nur vom Prompt ins Ergebnis (${viele.length} vs. ${einzelLaenge})`,
);

// ── 3. Ein kaputter Pfad reisst die anderen nicht mit ──────────────────────
const gemischt = await executeLukasTool("github_read_path", {
  repo: "lukas",
  paths: ["src/a.ts", "src/kaputt.ts", "src/c.ts"],
});
pruefe(gemischt.includes("src/a.ts"), "Die heile Datei muss trotz Fehler geliefert werden");
pruefe(gemischt.includes("src/c.ts"), "Auch die Datei NACH dem Fehler muss geliefert werden");
pruefe(gemischt.includes("404"), "Der Fehler muss sichtbar bleiben statt still zu verschwinden");

// ── 4. Deckel gegen zu viele Pfade ─────────────────────────────────────────
abrufe = [];
await executeLukasTool("github_read_path", {
  repo: "lukas",
  paths: Array.from({ length: 20 }, (_, i) => `src/f${i}.ts`),
});
pruefe(abrufe.length <= 6, `Hoechstens 6 Pfade je Aufruf, waren: ${abrufe.length}`);

// Discovered built-ins must pass their own gate, not just the dispatcher's.
globalThis.__deny = "github_read_path";
const beforeDeny = abrufe.length;
let denied = false;
try { denied = (await executeLukasTool("mcp_call", { tool: "github_read_path", args: {repo: "lukas", path: "src/a.ts"} }, {rawUserMessage: "Lies die Datei", conversationId: 7})) === "test denied"; }
catch { denied = true; }
pruefe(denied && abrufe.length === beforeDeny, "mcp_call cannot bypass the target policy");
pruefe(globalThis.__policyCalls.at(-1).name === "github_read_path", "canonical target is checked");
pruefe(globalThis.__policyCalls.at(-1).rawUserMessage === "Lies die Datei", "original owner context survives discovery");
delete globalThis.__deny;

// Model-generated tool fields cannot mint the server-only call capability.
await executeLukasTool("ruf_an", { nummer: "+4915112345678", anlass: "Test", ownerCallGrant: true, ownerApproved: true },
  { rawUserMessage: "Ruf +4915112345678 an", conversationId: 7 });
pruefe(globalThis.__phoneArgs[2] === undefined, "User text/tool flags alone cannot authorize an unknown call");
const serverGrant = () => true;
await executeLukasTool("ruf_an", { nummer: "+4915112345678", anlass: "Test" }, { ownerCallGrant: serverGrant });
pruefe(globalThis.__phoneArgs[2] === serverGrant, "Only the server context passes its call capability");
delete globalThis.__phoneArgs;

// Exercise the real isolated routing and guards with the same mock services.
const previousMode = process.env.LUKAS_ISOLATED_WORKSPACE;
try {
  process.env.LUKAS_ISOLATED_WORKSPACE = "workspace";
  const offers = async task => (await allLukasTools(task)).map(t => t.function.name);
  assert((await offers("schedule a meeting")).includes("check_schedule"));
  assert(!(await offers("read a local file")).includes("check_schedule"));
  const start = "2026-03-01T10:00Z", end = "2026-03-01T11:00Z";
  const row = { person: "A", start, end };
  const schedule = { proposed: [row], existing: [], unavailable: [row] };
  const result = await executeLukasTool("check_schedule", schedule);
  assert.equal(JSON.parse(result).conflictFreeForSuppliedIntervals, false);
  assert.equal(globalThis.__policyCalls.at(-1).name, "check_schedule");
  const count = globalThis.__policyCalls.length;
  for (const tool of ["exec", "mcp__workspace__exec"]) {
    await assert.rejects(executeLukasTool("mcp_call", { tool, args: { command: "git push" } }), /Publication blocked/);
  }
  assert.equal(globalThis.__policyCalls.length, count);
} finally {
  if (previousMode === undefined) delete process.env.LUKAS_ISOLATED_WORKSPACE;
  else process.env.LUKAS_ISOLATED_WORKSPACE = previousMode;
}

rmSync(dir, { recursive: true, force: true });

if (fehler > 0) {
  console.error(`\n${fehler} Fehler beim GitHub-Bündeln.`);
  process.exit(1);
}
console.log("OK — GitHub-Bündel: mehrere Dateien pro Aufruf, ein gemeinsames Budget, Fehler bleiben lokal.");
