// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Text from outside must not make Lukas slow and not name addresses of its own: the choice of tools
 * stays quick on hostile messages, WhatsApp media are only numbers, and Meta's check question comes
 * back as text. Database, model and network are dummies; the real route answers.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";

process.env.WHATSAPP_VERIFY_TOKEN = "fixture-verify";
process.env.WHATSAPP_APP_SECRET = "fixture-secret";
process.env.WHATSAPP_TOKEN = "fixture-token";
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
const dir = mkdtempSync(join(process.cwd(), ".user-input-check-"));
const quiet = "export const logger={info(){},warn(){},error(){},debug(){}};";
const stubs = {
  db: "export const db={};export const conversations={},messages={};", "logger": quiet,
  "lukas-brain": "export const runLukasTurn=()=>{throw Error('NO MODEL')};",
  "conversation-memory": "export const rememberAssistantMessage=()=>{},rememberUserMessage=()=>{};",
  "public-prompt": "export const buildPublicSystemPrompt=()=>'';", "debug-log": "export const recordDebugEvent=()=>{};",
};
let m, express;
try {
  await build({
    stdin: { resolveDir: process.cwd(), loader: "ts", contents: `
      export { selectTools } from "./src/lib/tool-selection";
      export { downloadWhatsAppMedia } from "./src/lib/whatsapp";
      export { parseHtmlHits } from "./src/lib/web-search";
      export { default as router } from "./src/routes/whatsapp";` },
    bundle: true, platform: "node", format: "esm", outfile: join(dir, "m.mjs"), logLevel: "silent",
    external: ["express", "express-rate-limit", "undici", "drizzle-orm"],
    plugins: [{ name: "stubs", setup(b) {
      b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "stub" }));
      b.onResolve({ filter: /\/(?:logger|lukas-brain|conversation-memory|public-prompt|debug-log)$/ }, (a) => ({ path: a.path.split("/").at(-1), namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({ contents: stubs[a.path] }));
    } }],
  });
  m = await import(pathToFileURL(join(dir, "m.mjs")));
  express = (await import("express")).default;
} finally { rmSync(dir, { recursive: true, force: true }); }

// The choice of tools: same answers as before, and no text makes it slow.
const tools = ["web_search", "fetch_url"].map((name) => ({ type: "function", function: { name, parameters: {} } }));
const chosen = (task) => m.selectTools(tools, task).map((t) => t.function.name).sort().join(" ");
const metrics = "Zeige die Aufrufe meiner Website https://example.org";
assert.equal(chosen(metrics), "", "Own numbers need no web");
const compared = chosen(metrics + " im Vergleich mit der Konkurrenz");
assert.notEqual(compared, "", "A comparison with others does");
assert.equal(chosen(metrics + " im VERGLEICH mit der KONKURRENZ"), compared);
assert.equal(chosen(metrics + " Konkurrenz im Vergleich"), "", "The order counts");
assert.equal(chosen(metrics + " im Vergleich\nKonkurrenz"), "", "Only within a line");
const page = "Öffne die Webseite aus dem Posteingang und ";
for (const word of ["lies", "prüfe", "PRÜFE", "pruefe"]) assert.equal(/fetch_url/.test(chosen(page + word + " sie")), word !== "lies", word);
const begun = performance.now();
m.selectTools(tools, "Aufrufe im Postfach " + "vergleich".repeat(60_000));
assert.ok(performance.now() - begun < 1000);

// Hits: a written "&quot;" stays what it was, it is not decoded twice.
const hit = (title) => m.parseHtmlHits(`<a class="result__a" href="https://example.org/a">${title}</a>`)[0].title;
assert.equal(hit("A &amp; B &quot;C&quot;"), 'A & B "C"');
assert.equal(hit("&amp;quot;"), "&quot;");

// Media: digits, nothing else reaches Meta's interface.
const real = globalThis.fetch, asked = [];
globalThis.fetch = async (url) => { asked.push(String(url)); return new Response("{}", { status: 404 }); };
for (const id of ["../me", "1/../2", "1?fields=x", "1#x", "", "a1", { toString: () => "../x" }]) assert.equal(await m.downloadWhatsAppMedia(id), null);
assert.deepEqual(asked, []);
await m.downloadWhatsAppMedia("1234567890123456");
assert.equal(asked.length, 1);
assert.match(asked[0], /^https:\/\/graph\.facebook\.com\/v[\d.]+\/1234567890123456$/);
globalThis.fetch = real;

// The webhook over HTTP.
const app = express();
app.use(express.json({ verify: (req, _res, raw) => { req.rawBody = raw; } }), m.router);
const server = await new Promise((done) => { const s = app.listen(0, "127.0.0.1", () => done(s)); });
const base = `http://127.0.0.1:${server.address().port}/whatsapp/webhook`;
try {
  const question = (token) => fetch(`${base}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=${encodeURIComponent("<script>1</script>")}`);
  const answer = await question("fixture-verify");
  assert.equal(await answer.text(), "<script>1</script>");
  assert.match(answer.headers.get("content-type"), /^text\/plain/);
  assert.equal((await question("wrong")).status, 403);
  const body = JSON.stringify({ entry: [] });
  const send = (signature) => fetch(base, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": signature }, body });
  const signed = "sha256=" + createHmac("sha256", "fixture-secret").update(body).digest("hex");
  for (let i = 0; i < 80; i++) assert.equal((await send(signed)).status, 200, "Signed messages are never slowed down");
  const refused = [];
  for (let i = 0; i < 70; i++) refused.push((await send("sha256=wrong")).status);
  assert.deepEqual([...new Set(refused)], [401, 429], "Forged ones are");
} finally { server.close(); }
console.log("OK — text from outside: tools, search hits, media and the WhatsApp webhook.");
