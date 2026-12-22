// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The approval card in the chat. After "allow" the exact action from the card runs. It is rebuilt
 * from the text the person saw, so nothing else may ever come out of that text, and the normal
 * policy still decides about it.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".card-check-"));
const mock = join(dir, "mock.mjs"), entry = join(dir, "entry.mjs"), out = join(dir, "out.mjs");
writeFileSync(mock, `const table = (n) => new Proxy({}, { get: (o, k) => String(k) });
export const approvals = table("approvals");
export const eq = (f, w) => (z) => z[f] === w;
export const gt = (f, w) => (z) => new Date(z[f]).getTime() > new Date(w).getTime();
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const desc = () => ({});
export const sql = () => ({ minusOne: true });
export const logger = { info(){}, warn(){}, error(){}, debug(){} };
export const isIsolatedBackend = () => true;
export const isLinkFromEmail = () => false;
globalThis.rows = [];
let id = 40;
export const db = {
  transaction: fn => fn({ ...db, execute: async () => ({}) }),
  select: () => ({ from: () => {
    const make = (c) => ({ where: (b) => make(b), orderBy: () => make(c),
      limit: async () => globalThis.rows.filter((z) => (c ? c(z) : true)),
      then: (r, j) => Promise.resolve(globalThis.rows.filter((z) => (c ? c(z) : true))).then(r, j) });
    return make(null);
  } }),
  update: () => ({ set: (values) => ({ where: (c) => ({ returning: async () => {
    const row = globalThis.rows.find(c);
    if (!row) return [];
    for (const [k, v] of Object.entries(values)) row[k] = v?.minusOne ? row[k] - 1 : v;
    return [{ ...row }];
  } }) }) }),
  insert: () => ({ values: (v) => ({ returning: async () => {
    const row = { id: ++id, createdAt: new Date(), decidedAt: null, geltung: "einmal", verbleibend: 0, ...v };
    globalThis.rows.push(row);
    return [row];
  } }) }),
};`);
writeFileSync(entry, `export { checkPolicy, argumentsFromPreview } from "../src/lib/policy.ts";
export { approvedCall } from "../src/lib/approved-call.ts";
export { createThoughtTranslator, isForeign } from "../src/lib/thought-language.ts";`);
try {
  await build({
    entryPoints: [entry], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent",
    alias: { "@workspace/db": mock, "drizzle-orm": mock },
    plugins: [{ name: "stubs", setup(b) { b.onResolve({ filter: /(^|\/)(logger|email|code-sandbox)$/ }, () => ({ path: mock })); } }],
  });
  const m = await import(`file://${out}`);
  const mail = { to: "kunde@example.com", subject: "Angebot", body: "Hallo,\n\nAn:      jemand\nBetreff: noch etwas\n\nGrüße" };

  // Request -> card -> allow -> exactly this mail, once.
  const asked = await m.checkPolicy("email_send", mail, 7);
  assert.equal(asked.allow, false);
  const [row] = globalThis.rows;
  assert.equal(row.conversationId, 7);
  assert.equal(await m.approvedCall(row.id, 7), null, "an undecided request runs nothing");
  Object.assign(row, { status: "allowed", decidedAt: new Date() });
  assert.equal(await m.approvedCall(row.id, 8), null, "another conversation cannot use it");
  assert.equal(await m.approvedCall(String(row.id), 7), null, "only a real number");
  const call = await m.approvedCall(row.id, 7);
  assert.deepEqual(call, { id: row.id, tool: "email_send", input: mail });
  assert.equal((await m.checkPolicy(call.tool, call.input, 7)).allow, true);
  assert.equal(await m.approvedCall(row.id, 7), null, "used up after one run");
  assert.equal((await m.checkPolicy(call.tool, call.input, 7)).allow, false, "a second identical mail needs a new decision");

  // Expired.
  Object.assign(globalThis.rows.at(-1), { status: "allowed", expiresAt: new Date(Date.now() - 1000) });
  assert.equal(await m.approvedCall(globalThis.rows.at(-1).id, 7), null);

  // Every other action travels as JSON and comes back unchanged.
  const change = { repo: "a/b", title: "Fix", files: [{ path: "x.ts", content: "const a = \"ä\";\n" }] };
  assert.deepEqual(m.argumentsFromPreview("propose_code_change", JSON.stringify(change, null, 2)), change);
  assert.deepEqual(m.argumentsFromPreview("mcp__x__y", JSON.stringify({ connector: { slug: "x" }, arguments: { a: 1 } }, null, 2)), { a: 1 });
  // Anything that does not lead back to the same text is refused.
  assert.equal(m.argumentsFromPreview("propose_code_change", JSON.stringify(change)), null);
  assert.equal(m.argumentsFromPreview("email_send", "An: a@b.c\nBetreff: x\n\ny"), null);
  assert.equal(m.argumentsFromPreview("send_sms", "ruf mich an"), null);
  assert.equal(m.argumentsFromPreview("mcp__shop__buy", JSON.stringify({ provider: {}, order: {}, afterSource: false }, null, 2)), null, "orders are never replayed");

  // Thoughts in the wrong language.
  assert.equal(m.isForeign("I need to check the repository first and then read the file.", "de"), true);
  assert.equal(m.isForeign("Ich prüfe zuerst das Repository und lese dann die Datei.", "de"), false);
  assert.equal(m.isForeign("Ich prüfe zuerst das Repository und lese dann die Datei.", "en"), true);
  assert.equal(m.isForeign("package.json", "de"), false, "short names stay");

  const run = async (language, pieces, translate) => {
    const sent = [];
    const thoughts = m.createThoughtTranslator({ language, translate, send: text => sent.push(text) });
    for (const piece of pieces) thoughts.append(piece);
    const saved = await thoughts.round();
    await new Promise(done => setTimeout(done, 30));
    return { sent: sent.join(""), saved };
  };
  const english = "I need to check the repository first and then read the file.\n\n";
  let result = await run("de", [english, "Ich lese jetzt die Datei und prüfe das Ergebnis."], async () => {
    await new Promise(done => setTimeout(done, 10));
    return "Ich prüfe zuerst das Repository.";
  });
  assert.equal(result.sent, "Ich prüfe zuerst das Repository.\n\nIch lese jetzt die Datei und prüfe das Ergebnis.", "the order holds");
  assert.equal(result.saved, result.sent);
  result = await run("de", [english], async () => { throw new Error("offline"); });
  assert.equal(result.sent, "", "a failed translation shows nothing in the wrong language");
  assert.equal(result.saved, english, "but the thought stays in the record");
  let calls = 0;
  result = await run("en", [english], async () => { calls++; return ""; });
  assert.deepEqual([calls, result.sent, result.saved], [0, english, undefined], "the right language costs nothing");
  result = await run("de", Array(100).fill(english.trim() + " " + english), async text => { calls += text.length; return "x"; });
  assert.ok(calls <= 8000, "one turn has a fixed ceiling");
  console.log("Approval card and thoughts: exact replay, single use and language correct");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
