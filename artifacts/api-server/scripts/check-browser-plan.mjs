// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Browser work without a card for every step: looking is free, a plain age question is answered with
 * what the person just said, and one website can be allowed for a conversation. Money, sending,
 * deleting and sign-ins keep their own card every time.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".browser-plan-check-"));
const mock = join(dir, "mock.mjs"), entry = join(dir, "entry.mjs"), out = join(dir, "out.mjs");
writeFileSync(mock, `const table = () => new Proxy({}, { get: (o, k) => String(k) });
export const approvals = table();
export const eq = (f, w) => (z) => z[f] === w;
export const gt = (f, w) => (z) => typeof w === "number" ? z[f] > w : new Date(z[f]).getTime() > new Date(w).getTime();
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const desc = () => ({});
export const sql = () => ({ minusOne: true });
export const logger = { info(){}, warn(){}, error(){}, debug(){} };
export const isIsolatedBackend = () => true;
export const isLinkFromEmail = (url) => String(url).includes("from-mail.example");
export const browserGuards = async () => globalThis.guards;
export const browserServiceConfigured = () => true;
globalThis.rows = []; globalThis.guards = true;
let id = 40;
const found = (c) => globalThis.rows.filter((z) => (c ? c(z) : true)).sort((a, b) => b.id - a.id);
const change = (values, c) => { const row = found(c)[0]; if (!row) return []; for (const [k, v] of Object.entries(values)) row[k] = v?.minusOne ? row[k] - 1 : v; return [{ ...row }]; };
export const db = {
  execute: async () => ({ rows: [] }),
  transaction: fn => fn({ ...db, execute: async () => ({}) }),
  select: () => ({ from: () => { const make = (c) => ({ where: (b) => make(b), orderBy: () => make(c), limit: async () => found(c).map(z => ({ ...z })) }); return make(null); } }),
  update: () => ({ set: (values) => ({ where: (c) => ({ returning: async () => change(values, c), then: (r, j) => Promise.resolve(change(values, c)).then(r, j) }) }) }),
  insert: () => ({ values: (v) => ({ returning: async () => { const row = { id: ++id, createdAt: new Date(), decidedAt: null, geltung: "einmal", verbleibend: 0, ...v }; globalThis.rows.push(row); return [row]; } }) }),
};`);
writeFileSync(entry, `export * from "../src/lib/browser-plan.ts";
export { checkPolicy, riskFor } from "../src/lib/policy.ts";
export { approvalTraits } from "../src/lib/approval-traits.ts";`);
try {
  await build({
    entryPoints: [entry], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent",
    alias: { "@workspace/db": mock, "drizzle-orm": mock },
    plugins: [{ name: "stubs", setup(b) { b.onResolve({ filter: /(^|\/)(logger|email|code-sandbox|browser-service)$/ }, () => ({ path: mock })); } }],
  });
  const m = await import(`file://${out}`);
  const plan = (...schritte) => ({ sitzung: "shop", schritte });
  const open = url => ({ art: "oeffne", url }), click = wahl => ({ art: "klicke", wahl }), wait = { art: "warte", ms: 1000 };

  // Looking changes nothing and asks nobody.
  for (const free of [plan(wait), plan(open("https://shop.example/vape?page=2"), { art: "scrolle", anzahl: 3 }, wait)]) {
    assert.equal(m.riskFor("browser_do", free), "R0");
    assert.equal((await m.checkPolicy("browser_do", free, 7)).allow, true);
  }
  for (const acts of [plan(open("https://shop.example/logout")), plan(open("https://shop.example/cart?confirm=1")), plan(open("https://shop.example/checkout")),
    plan(open("http://shop.example")), plan(open("https://user:pw@shop.example")), plan(open("https://shop.example/?q={{PASSWORT}}")), plan(click("Weiter")),
    { ...plan(wait), zahlung: { karte: 1 } }, { ...plan(wait), neu: 1 }, plan(wait, { art: "neu" }), plan(), { schritte: [wait] }])
    assert.equal(m.onlyLooks(acts), false, JSON.stringify(acts));
  assert.equal((await m.checkPolicy("browser_do", plan(open("https://from-mail.example/a")), 7)).allow, false, "a link from a mail still asks");

  // The age a person states about themselves.
  for (const [said, age] of [["Drück aif ja. Bin 25", 25], ["Ich bin 31, mach weiter", 31], ["bin über 18", 18], ["I'm 40, go ahead", 40], ["volljährig", 18], ["Klick auf Ja, ich bin Ü18", 18],
    ["Bin 17", null], ["Bin nicht 25", null], ["Ich bin unter 18", null], ["Bin 25 km weg", null], ["Wenn ich 25 wäre", null], ["Drück auf ja", null], [undefined, null]])
    assert.equal(m.statedAge(said), age, String(said));
  const yes = plan(click("text=Ja, ich bin über 18"));
  assert.deepEqual(await m.checkPolicy("browser_do", yes, 7, "Drück aif ja. Bin 25"), { allow: true, guard: { art: "alter", alter: 25 } });
  assert.equal((await m.checkPolicy("browser_do", yes, 7, "Drück auf ja")).allow, false, "an unknown age is never claimed");
  assert.equal(m.answersAge(plan(click("button[type=submit]")), "Bin 25"), 25);
  for (const more of [plan(click("Ja"), click("Weiter")), plan(click("Ja"), { art: "tippe", wahl: "#a", text: "x" }), plan(click("Jetzt kaufen"))])
    assert.equal(m.answersAge(more, "Bin 25"), null);

  // One yes for a website in this conversation.
  m.notePage(7, "shop", "https://www.shop.example/vape");
  globalThis.rows.length = 0;
  const next = plan(click("Nur Pods zeigen"));
  assert.equal((await m.checkPolicy("browser_do", { ...next, vorhaben: "Ich zeige nur Pods an." }, 7)).allow, false);
  const [row] = globalThis.rows;
  assert.deepEqual(m.approvalTraits(row), { sitzung: true, heikel: false, seite: "shop.example" });
  assert.equal((await m.checkPolicy("browser_do", { ...next, vorhaben: "Anders gesagt." }, 7)).approvalId, row.id, "the sentence does not make a second request");
  Object.assign(row, { status: "allowed", geltung: "auftrag", verbleibend: 2, expiresAt: new Date(Date.now() + 1e6) });
  const guard = { art: "sitzung", hosts: ["shop.example"] };
  assert.deepEqual(await m.checkPolicy("browser_do", plan(click("In den Warenkorb")), 7), { allow: true, guard });
  assert.equal(row.verbleibend, 1);
  globalThis.guards = false;
  assert.equal((await m.checkPolicy("browser_do", plan(click("Mehr")), 7)).allow, false, "an older browser cannot check single elements");
  globalThis.guards = true;
  for (const [what, conversation] of [[plan(click("Jetzt kaufen")), 7], [plan(click("Konto löschen")), 7], [plan(click("Nachricht absenden")), 7], [plan({ art: "lade_hoch", wahl: "#f", datei: "a" }), 7],
    [plan({ art: "tippe", wahl: "#p", text: "{{PASSWORT}}" }), 7], [plan(open("https://other.example/"), click("Mehr")), 7], [{ ...plan(click("Mehr")), sitzung: "bank" }, 7],
    [{ ...plan(click("Mehr")), einzelfreigabe: true }, 7], [plan(click("Mehr")), 8]])
    assert.equal((await m.checkPolicy("browser_do", what, conversation)).allow, false, JSON.stringify(what));
  assert.equal(row.verbleibend, 1, "a refused plan uses nothing up");
  assert.equal((await m.checkPolicy("browser_do", plan(click("Mehr")), 7)).allow, true);
  assert.equal((await m.checkPolicy("browser_do", plan(click("Noch mehr")), 7)).allow, false, "the net below it holds");

  // Face ID: what a page is asked to do decides, not that a browser is used.
  const traits = (tool, input, more = {}) => m.approvalTraits({ tool, riskTier: "R3", conversationId: 7, connectorScope: null, argumentsPreview: JSON.stringify(input, null, 2), ...more });
  assert.equal(traits("browser_do", plan(click("Weiter"))).heikel, false);
  for (const grave of [plan(click("Jetzt kaufen")), plan(click("Konto löschen")), plan({ art: "tippe", wahl: "#p", text: "{{PASSWORT}}" }), { ...plan(click("Weiter")), zahlung: { karte: 1, haendler: "a", betrag: 1, waehrung: "EUR" } }])
    assert.equal(traits("browser_do", grave).heikel, true, JSON.stringify(grave));
  const service = (tool, args) => traits(`mcp__a__${tool}`, { connector: { slug: "a", tool, scope: "s" }, arguments: args }, { riskTier: "R2" });
  assert.equal(service("create_note", { text: "x" }).heikel, false);
  assert.equal(service("delete_note", {}).heikel, true);
  assert.equal(service("update_settings", { dailyBudget: 20 }).heikel, true);
  assert.equal(traits("execute_on_host", { command: "ls" }).heikel, true);
  for (const tool of ["email_send", "send_sms", "ruf_an"]) assert.deepEqual([traits(tool, { an: "a" }, { riskTier: "R2" }).sitzung, traits(tool, { an: "a" }, { riskTier: "R2" }).heikel], [false, false]);

  const words = file => /DELICATE = (\/.*\/iu);/.exec(readFileSync(file, "utf8"))[1];
  assert.equal(words("src/lib/browser-plan.ts"), words("../../services/browser/engine.mjs"), "server and browser know the same words");
  console.log("Browser plans: looking is free, one website per conversation, delicate steps one by one.");
} finally { rmSync(dir, { recursive: true, force: true }); }
