// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Checks that github_read_path reads multiple files in ONE call. But understanding a repo means
 * looking at a dozen files — and each one cost a full round through the model, so the complete
 * prompt again. Three things must be right, and each of them is silent: 1 a single path must
 * continue to function (old call form); 2 several paths share ONE text budget; otherwise, bumping
 * shifts the cost only from prompt to result. A broken path must not drag the others along.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".ghbuendel-check-"));
const out = join(dir, "tools.mjs");
const mock = join(dir, "attrappe.mjs");

writeFileSync(
  mock,
  `
export const db = new Proxy({}, { get: () => () => ({}) });
export const memoriesTable = {}; export const goalsTable = {}; export const diaryTable = {};
export const eq = () => ({});
export const and = () => ({});
export const isNull = () => ({});
export const logger = { warn() {}, info() {}, error() {} };
export const browserServiceConfigured = () => !!globalThis.__browser; export const requestHandover = () => ""; export const notePage = () => {};
export const walletRpc = () => { throw Error("Unexpected wallet call"); };
export const needsWalletStamp = () => false;
export const getTradingStats = () => { throw Error("Unexpected trading call"); };
export const walletForPlan = async () => ({}); export class WalletError extends Error {} export const useWallet = async () => "";

// Record policy decisions and allow reads unless the fixture specifies a denial.
export const checkPolicy = async (name, input, conversationId, rawUserMessage) => { globalThis.__policyCalls ??= []; globalThis.__policyCalls.push({name, input, conversationId, rawUserMessage}); return globalThis.__deny === name ? {allow: false, message: "test denied"} : {allow: true}; };
// The tool bundle imports its policy hint even for read tests.
export const policyHint = () => "";
export const markExternalContent = () => {};
// Keep the emergency stop off and pass the read through the ledger.
export const riskFor = () => "R0";
export const emergencyStopActive = () => false;
export const emergencyStopNotice = (name) => "stopp " + name;
export const needsActionLedger = () => false;
export const withActionLedger = (_n, _i, _c, arbeit) => arbeit();
// The bundle imports the network guard. Its unit tests cover target validation.
export const safeFetch = (url, init) => fetch(url, init);
export const validateDestination = async (url) => new URL(url);
export const sendSms = async () => ({ ok: true, status: "SUCCESS", nummer: "+49", segmente: 1 });
export const operatePage = async () => ({ ok: true, url: "", titel: "", schritte: [], felder: [], text: "" });
export const recordImage = () => {};
export const screenshotAllowed = () => true;
export const recordGoalWork = async () => {};
export const goalSummary = async () => ({ arbeitsgaenge: 0 });
export const summaryLine = () => "";
export const setMcpRiskTiers = () => {};
// Stub the web readers for this bundle.
export const fetchUrl = async () => "";
export const browsePage = async (...args) => { globalThis.__render = args; return "rendered"; };

// Control the response from GitHub.
export const githubRequest = async (pfad) => globalThis.__gh(pfad);
export const resolveGithubOwner = async (repo) => ({ owner: "anna", repo });
export const ownRepoRef = () => null;

export const MCP_TOOL_PREFIX = "mcp__";
export const activeServers = async () => globalThis.__searchServers ?? [];
export const recordToolSearch = (...args) => globalThis.__searchRecords.push(args);
export const callMcpTool = async () => "";
export const orderChannel = async () => { throw Error("Unexpected order transport"); };
export const submitOrder = async () => { throw Error("Unexpected purchase"); };
export const sortMcpTools = (t) => t;
export const setLukasStatus = async () => {};
export const recordEmotion = async () => {};
export const queryRows = async () => [];
export const searchEmails = async () => []; export const readEmail = async () => "";
export const sendEmail = async () => "";
export const checkEmailSetup = () => {};
/* The send guard has its own idempotency tests. */
export const onlyOnce = async (art, schluessel, arbeit) => ({ wiederholung: false, ergebnis: await arbeit() });
/* This test needs no credentials or browser actions. */
export const accessFor = async () => ({});
export const fingerabdruck = (...teile) => teile.map(String).join("|");
export const executeCommand = async () => ""; export const resetSandbox = async () => "";
export const executeOnHost = async () => "";
export const renderPage = async () => "";
export const webSearch = async () => "";
export const nimbleResearch = () => { throw Error("Unexpected research in the GitHub fixture"); };
export const pagePurpose = () => undefined;
export const searchPurpose = () => undefined;
export const searchProviders = () => []; export const SEARCH_KINDS = []; export const SEARCH_AGES = []; export const oneOf = () => undefined;
export const createProposal = async () => ({});
export const getProposal = async (id) => id===5 ? globalThis.__proposal : null;
export const runSubagent = async () => ""; export const subagentOverview = async () => "";
export const createSubagent = async () => ""; export const fixError = async () => "";
export const notifyOperator = async () => "";
export const startCall = async (...args) => { globalThis.__phoneArgs = args; return "mock call"; };
export const phoneStatus = async input => { globalThis.__phoneStatusArgs = input; return "mock phone status"; };
export const phoneContacts = async () => "mock contacts";
export const errorGroups = async () => [];
export const usageOverview = () => [];
`,
);

await build({
  stdin: { contents: 'export { executeLukasTool, allLukasTools } from "./src/lib/lukas-tools"; export { withResultStore } from "./src/lib/ai/result-store";',
    loader: "ts", resolveDir: process.cwd() },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  external: ["openai"],
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        // Keep pure dispatcher dependencies real. Mock network, policy and persistence.
        const local = new Set([
          "./modules", "./sensitive-profile", "./optional-tools", "./owner-call-grant", "./phone-number",
          "./browser-receipt", "./tool-selection", "./sms-status-question", "./lukas-tool-catalog", "./read-cache", "./host-command-policy",
          "./workspace-safety", "./workspace-calendar", "./workspace-tools",
          "./github-tools", "./connector-discovery", "./workspace-exports", "./workspace-evidence", "./email-envelope", "./mcp-contract",
        ]);
        b.onResolve({ filter: /^\.\// }, (args) =>
          (args.importer.includes("/handler-") || args.importer.endsWith("lukas-tools.ts") || args.importer.endsWith("github-tools.ts") || args.importer.endsWith("connector-discovery.ts")) && !args.path.startsWith("./handler-") && !local.has(args.path) ? { path: mock } : undefined,
        );
      },
    },
  ],
});

const { executeLukasTool, allLukasTools, withResultStore } = await import(out);
{
  globalThis.__searchRecords = [];
  globalThis.__searchServers = [{slug:"fixture",enabled:true,selectedTools:[],tools:[{name:"fixture_lookup"}]}];
  try {
    await executeLukasTool("mcp_find_tool",{query:"mcp__fixture__fixture_lookup"});
    await executeLukasTool("mcp_find_tool",{query:"no_match_fixture_query"});
    assert.deepEqual(globalThis.__searchRecords,[[true],[false]],"one flag per search without query text");
  } finally {
    delete globalThis.__searchRecords;
    delete globalThis.__searchServers;
  }
}
{
  const history = { stabilKey: "fixture-closed-input" };
  assert.ok((await allLukasTools("Search the web for a recipe", undefined, history)).length);
  const draft = "Use only the supplied facts. Draft only. No external actions.";
  assert.deepEqual(await allLukasTools(draft, ["email_send"], history), []);
  assert.ok((await allLukasTools("Search the web for a recipe", undefined, history)).length);
  const url = "https://example.com/catalog";
  const open = {art:"oeffne",url};
  const read = {publicRead:true,schritte:[open,{art:"scrolle",anzahl:2}]};
  const ctx = {conversationId:7,rawUserMessage:"Look up available products"};
  await assert.rejects(executeLukasTool("browser_do",read,ctx),/isolated browser/);
  globalThis.__browser = true;
  await assert.rejects(executeLukasTool("browser_do",{schritte:[open]},ctx),/named browser session/);
  const before = globalThis.__policyCalls?.length ?? 0;
  for (const bad of [
    {...read,sitzung:"shop"}, {...read,publicRead:"true"}, {...read,zugang:{}},
    ...["tippe","waehle","klicke","taste","lade_hoch","warte","oeffne"].map(art=>({...read,schritte:[open,{art}]})),
    ...[0,21,0.5,"1"].map(anzahl=>({...read,schritte:[open,{art:"scrolle",anzahl}]})),
    {...read,schritte:[{...open,text:"hidden"}]}, {...read,schritte:[open,null]},
    ...["file:///tmp","https://user:pass@example.org","https://example.org/{{PIN}}"].map(url=>({...read,schritte:[{...open,url}]})),
  ]) await assert.rejects(executeLukasTool("browser_do",bad,ctx),/Public browsing/);
  assert.equal(globalThis.__policyCalls?.length ?? 0,before);
  globalThis.__deny="browse_page";
  assert.equal(await executeLukasTool("mcp_call",{tool:"browser_do",args:read},ctx),"test denied");
  assert.equal(globalThis.__render,undefined);
  assert.deepEqual(globalThis.__policyCalls.at(-1),{name:"browse_page",input:{url,scrolls:2},...ctx});
  globalThis.__deny=undefined;
  assert.equal(await executeLukasTool("browser_do",read,ctx),"rendered");
  assert.deepEqual(globalThis.__render.slice(0,3),[url,0,2]);
  globalThis.__deny="browser_do";
  const transaction = {sitzung:"shop",schritte:[{art:"klicke",wahl:"#submit"}]};
  const pending = executeLukasTool("browser_do",transaction,ctx);
  transaction.schritte[0].wahl="#changed";
  assert.equal(await pending,"test denied");
  assert.equal(globalThis.__policyCalls.at(-1).input.schritte[0].wahl,"#submit");
  globalThis.__deny=undefined;
  globalThis.__browser=false;
  // The fake service returns ok:true with no step confirmations.
  const result = await executeLukasTool("browser_do", {
    sitzung: "fixture", schritte: [{art: "klicke", wahl: "#save"}],
  }, { ownerDashboard: true, conversationId: 7 });
  assert.equal(JSON.parse(result).status, "unklar");
  assert.match(JSON.parse(result).detail, /^Fehler: Ablauf unvollständig/);
}
{
  const owner = { ownerDashboard: true, conversationId: 7 };
  const lookup = (args, ctx=owner) => executeLukasTool("read_code_proposal", args, ctx).then(JSON.parse);
  const url = "https://github.com/company/app/pull/42";
  globalThis.__proposal = { id:5, status:"accepted", repo:"company/app", pullRequestUrl:url,
    title:"Proposal", summary:"Fix", reasoning:"Test", files:[{path:"file.ts", content:"a".repeat(8000)+"tail"}] };
  let reads = 0;
  globalThis.__gh = async path => {
    reads++;
    assert.equal(path,"/repos/company/app/pulls/42");
    return { html_url:url, merged:false, state:"open" };
  };
  await assert.rejects(lookup({id:5,ownerDashboard:true},{}),/private/);
  await assert.rejects(executeLukasTool("mcp_call",{tool:"read_code_proposal",args:{id:5}}),/private/);
  await assert.rejects(lookup({id:0}), /positive/);
  await assert.rejects(lookup({id:5,path:"missing"}), /exact/);
  assert.deepEqual(await lookup({id:6}),{id:6,found:false});
  const summary=await lookup({id:5});
  assert.equal(summary.decision,"accepted");
  assert.equal(summary.github,"not_checked");
  assert.equal(summary.proposedFile,undefined);
  assert.equal(reads,0);
  assert.equal((await lookup({id:5,checkGithub:true})).github,"open");
  assert.equal(reads,1);
  const first=await lookup({id:5,path:"file.ts"});
  assert.equal(first.proposedFile.nextOffset,8000);
  assert.equal((await lookup({id:5,path:"file.ts",offset:8000})).proposedFile.content,"tail");
  globalThis.__gh=async()=>({html_url:url,merged:true,state:"closed"});
  assert.equal((await lookup({id:5,checkGithub:true})).github,"merged");
  globalThis.__gh=async()=>({html_url:url,merged:false,state:"closed"});
  assert.equal((await lookup({id:5,checkGithub:true})).github,"closed_unmerged");
  globalThis.__gh=async()=>{throw Error("unavailable")};
  assert.equal((await lookup({id:5,checkGithub:true})).github,"unknown");
  globalThis.__proposal.pullRequestUrl="https://example.invalid/x";
  globalThis.__gh=async()=>{reads++};
  assert.equal((await lookup({id:5,checkGithub:true})).github,"unknown");
  assert.equal(reads,1);
  delete globalThis.__proposal;
  for (const prompt of ["Prüf deine Werkzeuge", "Wurde Vorschlag #5 angenommen?", "Read proposal #6"]) {
    assert.ok((await allLukasTools(prompt)).some(t=>t.function?.name==="read_code_proposal"),prompt);
  }
  console.log("PASS private proposal read, separate PR state, file paging, tool routing and scope");
}
const historyFilter = { suche: "11880", richtung: "eingehend", limit: 20, offset: 10 };
assert.equal(await executeLukasTool("telefon_status", historyFilter), "mock phone status");
assert.deepEqual(globalThis.__phoneStatusArgs, historyFilter, "History filters reach the phone reader through the real dispatcher");
delete globalThis.__phoneStatusArgs;

let errorValue = 0;
const check = (condition, text) => {
  if (!condition) {
    console.error("FEHLER — " + text);
    errorValue++;
  }
};

// GitHub dummy: each file delivers 40,000 characters to make the budget work.
const file = (name) => ({ type: "file", encoding: "utf-8", content: `${name}:` + "x".repeat(40000) });
let retrieval = [];
globalThis.__gh = async (pathValue) => {
  retrieval.push(pathValue);
  if (pathValue.includes("kaputt")) throw new Error("GitHub API 404: Not Found");
  return file(pathValue);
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
  assert.equal(retrieval.length,1);
  assert.equal(globalThis.__policyCalls.length,before+2);
  globalThis.__deny = "github_read_path";
  try {
    assert.equal(await discovered(),"test denied");
    assert.equal(globalThis.__policyCalls.length,before+3);
  } finally { delete globalThis.__deny; }
  assert.equal(await start(),a);
  assert.equal(retrieval.length,1);
  assert.equal(globalThis.__policyCalls.length,before+4);
});
console.log("PASS one shared read, four distinct authorization checks, denial honored");

// 1st single path, old call form
retrieval = [];
const individual = await executeLukasTool("github_read_path", { repo: "lukas", path: "src/a.ts" });
check(retrieval.length === 1, `Ein Pfad = ein Abruf, waren: ${retrieval.length}`);
check(individual.includes("[... gekürzt]"), "Eine grosse Datei muss weiterhin gekuerzt werden");
const singleLength = individual.length;

// Checks
retrieval = [];
const many = await executeLukasTool("github_read_path", {
  repo: "lukas",
  paths: ["src/a.ts", "src/b.ts", "src/c.ts"],
});
check(retrieval.length === 3, `Drei Pfade = drei Abrufe in EINEM Werkzeugaufruf, waren: ${retrieval.length}`);
for (const p of ["src/a.ts", "src/b.ts", "src/c.ts"]) {
  check(many.includes(p), `Der Inhalt von ${p} muss im Ergebnis stehen`);
}
check(
  many.length < singleLength * 2,
  `Drei Dateien duerfen nicht dreimal so viel Text liefern — sonst wandert die Last nur vom Prompt ins Ergebnis (${many.length} vs. ${singleLength})`,
);

// A failure on one path must preserve the other results.
const mixed = await executeLukasTool("github_read_path", {
  repo: "lukas",
  paths: ["src/a.ts", "src/kaputt.ts", "src/c.ts"],
});
check(mixed.includes("src/a.ts"), "Die heile Datei muss trotz Fehler geliefert werden");
check(mixed.includes("src/c.ts"), "Auch die Datei NACH dem Fehler muss geliefert werden");
check(mixed.includes("404"), "Der Fehler muss sichtbar bleiben statt still zu verschwinden");

// 4. Cover against too many paths
retrieval = [];
await executeLukasTool("github_read_path", {
  repo: "lukas",
  paths: Array.from({ length: 20 }, (_, i) => `src/f${i}.ts`),
});
check(retrieval.length <= 6, `Hoechstens 6 Pfade je Aufruf, waren: ${retrieval.length}`);

// Discovered built-ins must pass their own gate, not just the dispatcher's.
globalThis.__deny = "github_read_path";
const beforeDeny = retrieval.length;
let denied = false;
try { denied = (await executeLukasTool("mcp_call", { tool: "github_read_path", args: {repo: "lukas", path: "src/a.ts"} }, {rawUserMessage: "Lies die Datei", conversationId: 7})) === "test denied"; }
catch { denied = true; }
check(denied && retrieval.length === beforeDeny, "mcp_call cannot bypass the target policy");
check(globalThis.__policyCalls.at(-1).name === "github_read_path", "canonical target is checked");
check(globalThis.__policyCalls.at(-1).rawUserMessage === "Lies die Datei", "original owner context survives discovery");
delete globalThis.__deny;

// Model-generated tool fields cannot mint the server-only call capability.
await executeLukasTool("ruf_an", { nummer: "+4915112345678", anlass: "Test", ownerCallGrant: true, ownerApproved: true },
  { rawUserMessage: "Ruf +4915112345678 an", conversationId: 7 });
check(globalThis.__phoneArgs[2] === undefined, "User text/tool flags alone cannot authorize an unknown call");
const serverGrant = () => true;
await executeLukasTool("ruf_an", { nummer: "+4915112345678", anlass: "Test" }, { ownerCallGrant: serverGrant });
check(globalThis.__phoneArgs[2] === serverGrant, "Only the server context passes its call capability");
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

if (errorValue > 0) {
  console.error(`\n${errorValue} Fehler beim GitHub-Bündeln.`);
  process.exit(1);
}
console.log("OK — GitHub bundles: multiple files per call, a common budget, errors remain local.");
