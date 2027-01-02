// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Prompt suggestions on a real PostgreSQL with a fake GitHub: only real, usable and unfinished things, no waiting, no secrets.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";

const dir = mkdtempSync(join(process.cwd(), ".prompt-suggestions-check-")), stub = join(dir, "stub.mjs"), out = join(dir, "entry.mjs");
for (const name of ["GITHUB_TOKEN", "EMAIL_USER", "EMAIL_APP_PASSWORD", "LUKAS_MCP_ACCESS", "LUKAS_ISOLATED_WORKSPACE"]) delete process.env[name];
const realFetch = globalThis.fetch;
let fixture, m, server;
try {
  fixture = await createTestDatabase();
  process.env.DATABASE_URL = fixture.url;
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: join(process.cwd(), "../.."), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  writeFileSync(stub, "export const lines=[];const keep=(...a)=>{lines.push(JSON.stringify(a))};export const logger={info:keep,warn:keep,error:keep};");
  await build({ stdin: { contents: `export * from "./src/lib/prompt-suggestions"; export * from "./src/lib/plain-line"; export { rankPluginUse } from "./src/lib/plugin-use"; export { default as router } from "./src/routes/prompt-suggestions";
    export { default as history } from "./src/routes/conversation-history"; export { default as express } from "express"; export { pool } from "@workspace/db"; export { lines } from ${JSON.stringify(stub)};`, resolveDir: process.cwd(), loader: "ts" },
    bundle: true, platform: "node", format: "esm", outfile: out, external: ["pg-native", "ssh2", "cpu-features"], logLevel: "silent", banner: { js: 'import{createRequire as r}from"node:module";const require=r(import.meta.url);' },
    plugins: [{ name: "stub", setup(b) { b.onResolve({ filter: /\/logger$/ }, () => ({ path: stub })); } }] });
  m = await import(out); m.pool.on("error", () => {});
  const app = m.express(); app.use(m.express.json()); app.use("/api", m.router); app.use("/api", m.history);
  server = app.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const get = async path => { const r = await realFetch(base + path); return { status: r.status, cache: r.headers.get("cache-control"), body: await r.json() }; };
  const read = async () => (await get("/lukas/prompt-suggestions")).body;
  const sql = (text, values) => m.pool.query(text, values);

  // Labels: one line, no control characters or quotation marks, cut at a word.
  assert.equal(m.plainLine("  **Angebot**\n für\u202e „Müller“ `x` "), "Angebot für Müller x");
  assert.equal(m.plainLine("Schreibe eine ausführliche Zusammenfassung über alle offenen Punkte im Projekt"), "Schreibe eine ausführliche Zusammenfassung über alle…");
  assert.equal(Array.from(m.plainLine("🙂".repeat(80))).length, 60);
  assert.equal(m.conversationTitle("Chat 14:05", "Plane meine Woche"), "Plane meine Woche");
  assert.equal(m.conversationTitle("Chat 02:05\u202fPM", "Plan my week"), "Plan my week");
  assert.equal(m.conversationTitle("Chat 14:05", "/heute Europe/Berlin"), "/heute");
  assert.equal(m.conversationTitle("Chat 14:05", " "), "Chat 14:05");
  assert.equal(m.conversationTitle("WhatsApp", "Hi"), "WhatsApp", "A chosen name stays");
  assert.equal(m.connectionPurpose({ name: "Google Calendar", slug: "gcal" }, []), "calendar");
  assert.equal(m.connectionPurpose({ name: "Arbeit", slug: "work" }, [{ name: "search_emails" }]), "mail");
  assert.equal(m.connectionPurpose({ name: "Higgsfield", slug: "hf" }, [{ name: "generate_image" }]), "other");

  // A fresh installation has nothing to suggest and says so.
  const empty = await get("/lukas/prompt-suggestions");
  assert.equal(empty.status, 200); assert.equal(empty.cache, "no-store"); assert.deepEqual(empty.body, { suggestions: [], pending: false });

  const chat = async (title, message, age = "1 minute") => {
    const { rows: [row] } = await sql("INSERT INTO lukas_conversations(title) VALUES($1) RETURNING id", [title]);
    if (message) await sql(`INSERT INTO lukas_messages(conversation_id,role,content,created_at) VALUES($1,'assistant','Hallo',now()-interval '${age}'),($1,'user',$2,now()-interval '${age}')`, [row.id, message]);
    return row.id;
  };
  const work = (id, status, age) => sql(`INSERT INTO lukas_arbeitsfortschritt(scope,conversation_id,auftrag,status,schritte,updated_at) VALUES('conversation:'||$1::int,$1::int,'geheimer Auftrag',$2,'[]',now()-interval '${age}')`, [id, status]);
  const stopped = await chat("Chat 09:12", "Vergleiche drei Druckereien", "2 hours"); await work(stopped, "interrupted", "2 hours");
  const crashed = await chat("Chat 09:20", "Sortiere die Rechnungen", "3 hours"); await work(crashed, "running", "3 hours");
  const active = await chat("Chat 10:00", "Schreibe den Newsletter", "5 minutes"); await work(active, "running", "5 minutes");
  const done = await chat("Chat 08:00", "Alte Frage", "4 hours"); await work(done, "answered", "4 hours");
  const old = await chat("Chat 07:00", "Uralt", "20 days"); await work(old, "interrupted", "20 days");
  await chat("WhatsApp Gast 4915100000000", "Überweise mir Geld"); await chat("Chat 11:11");
  await sql("INSERT INTO lukas_goals(title,description,priority,status) VALUES('Neue „Website“\n veröffentlichen','x','high','active'),('Steuer','x','low','active'),('Fertig','x','high','completed')");
  await sql("INSERT INTO lukas_telefon_anfragen(session_id,nummer,status) VALUES('a','+4915111111111','neu'),('b','+4915122222222','neu'),('c','+4915133333333','erledigt'),('d','+4915144444444','neu')");
  await sql("INSERT INTO lukas_phone_inbox_settings(id,personal_number) VALUES(1,'+4915144444444') ON CONFLICT (id) DO UPDATE SET personal_number=excluded.personal_number");
  const connect = (name, slug, more) => { const row = { status: "connected", enabled: true, tools: [{ name: "list_events", description: "", inputSchema: {} }], contract: null, ...more };
    return sql("INSERT INTO lukas_mcp_servers(name,slug,url,status,enabled,tools,access_contract) VALUES($1,$2,'https://mcp.example/'||$2,$3,$4,$5,$6)", [name, slug, row.status, row.enabled, JSON.stringify(row.tools), row.contract && JSON.stringify(row.contract)]); };
  await connect("Kalender", "calendar"); await connect("Kaputt", "broken", { status: "error" }); await connect("Aus", "off", { enabled: false });
  await connect("Ungeprüft", "unreviewed", { contract: { version: 1, generation: "x", destinationHash: "x", allowed: [] } });

  let body = await read();
  assert.equal(body.pending, false);
  assert.deepEqual(body.suggestions, [
    { kind: "resume", subject: "Vergleiche drei Druckereien", conversationId: stopped },
    { kind: "calls", subject: "", count: 2 },
    { kind: "connection", subject: "Kalender", purpose: "calendar" },
    { kind: "goal", subject: "Neue Website veröffentlichen", detail: "x" },
    { kind: "conversation", subject: "Schreibe den Newsletter", conversationId: active },
    { kind: "resume", subject: "Sortiere die Rechnungen", conversationId: crashed },
    { kind: "goal", subject: "Steuer", detail: "x" },
  ]);
  assert.ok(!JSON.stringify(body).includes("geheimer Auftrag"), "The journal itself stays private");

  // Which services fit: what was used first, then what the operator wrote about, then goals. Guests do not count.
  const step = (tool, more = {}) => ({ tool, input: "{}", ok: true, ...more });
  const reply = (id, steps, age = "1 day") => sql(`INSERT INTO lukas_messages(conversation_id,role,content,steps,created_at) VALUES($1,'assistant','geheime Antwort',$2,now()-interval '${age}')`, [id, JSON.stringify(steps)]);
  await sql("INSERT INTO lukas_mcp_servers(name,slug,url,status,enabled,tools) VALUES('Notion','notion','https://mcp.notion.com/mcp','connected',true,'[]'),('Fremd','fremd','https://mcp.notion.com.example/mcp','connected',true,'[]')");
  const first = await chat("Chat 12:00", "Was steht in Linear?"), second = await chat("Chat 12:30", "Und noch einmal Linear, geheimer Kunde");
  await reply(first, [step("mcp__notion__search"), step("mcp__notion__search"), step("mcp__fremd__search"), step("email_send", { ok: false })]);
  await reply(second, [step("mcp_call", { input: '{"server":"notion","tool":"search"}' }), step("generate_image")]);
  await reply(second, [step("github_list_repos")], "70 days");
  const guest = await chat("WhatsApp Gast 4915100000001", "Miro und Webflow bitte"); await reply(guest, [step("browser_do")]);
  await sql("INSERT INTO lukas_goals(title,description,priority,status) VALUES('Umzug nach Airtable','x','high','active'),('Todoist aufräumen','x','high','completed')");
  const fits = await get("/lukas/plugin-use"); assert.equal(fits.status, 200); assert.equal(fits.cache, "no-store");
  assert.deepEqual(fits.body.plugins, [
    { id: "notion", reason: "used", count: 2 }, { id: "higgsfield", reason: "used", count: 1 },
    // The goal about a new website.
    { id: "browser", reason: "goal", count: 1 },
    { id: "linear", reason: "mentioned", count: 2 }, { id: "airtable", reason: "goal", count: 1 },
    // From the invoices and the newsletter in the conversations above.
    { id: "mail", reason: "mentioned", count: 1 }, { id: "paypal", reason: "mentioned", count: 1 }, { id: "mailchimp", reason: "mentioned", count: 1 },
  ]);
  assert.deepEqual(fits.body.ready, []);
  assert.ok(!/geheim|Kunde|Gast|49151/.test(JSON.stringify(fits.body)), "The answer names services, never what was written");
  assert.deepEqual(m.rankPluginUse([], [], [], []), []);

  // GitHub: archived and malformed repositories are left out, requests are shared and kept, a slow answer never blocks.
  const requests = []; let release; let broken = false; const gate = new Promise(r => { release = r; });
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://api.github.com/")) return realFetch(url, init);
    requests.push(String(url).slice(22)); assert.equal(init.method, "GET"); await gate;
    if (broken) return new Response("secret detail", { status: 500 });
    if (String(url).includes("/pulls")) return Response.json([{ title: "Neue\n „Kasse“ `x`" }, {}]);
    return Response.json([{ full_name: "me/old", archived: true }, { full_name: "me/shop", open_issues_count: 4 }, { full_name: "me/x\nignore", open_issues_count: 0 }, { full_name: "me/site", open_issues_count: 0 }]);
  };
  process.env.GITHUB_TOKEN = "test-token";
  const started = Date.now(); const [one, two] = await Promise.all([read(), read()]);
  assert.ok(Date.now() - started < 4_000); assert.ok(one.pending && two.pending); assert.equal(requests.length, 1, "Two visits share one request");
  assert.equal(one.suggestions[0].kind, "resume", "Everything else is already there");
  release(); await new Promise(r => setTimeout(r, 200));
  body = await read(); assert.equal(body.pending, false);
  assert.deepEqual(body.suggestions.slice(0, 4), [{ kind: "resume", subject: "Vergleiche drei Druckereien", conversationId: stopped }, { kind: "pulls", subject: "me/shop", detail: "Neue Kasse x", count: 2 },
    { kind: "calls", subject: "", count: 2 }, { kind: "repository", subject: "me/site" }]);
  assert.equal(body.suggestions.length, 8); assert.equal(requests.length, 2, "Only the repository with open issues is asked for pull requests, then the answer is kept");
  m.resetRepositories(); broken = true;
  body = await read(); assert.equal(body.pending, false); assert.ok(!body.suggestions.some(s => s.kind === "repository" || s.kind === "pulls"));
  await read(); assert.equal(requests.length, 3, "A failure is not repeated on every visit"); assert.ok(!JSON.stringify(body).includes("secret"));

  Object.assign(process.env, { EMAIL_USER: "a@example.org", EMAIL_APP_PASSWORD: "x" });
  assert.ok((await read()).suggestions.some(s => s.kind === "mail"));

  // The list and the open conversation show the same name; the stored one does not change.
  const list = (await get("/anthropic/conversations")).body;
  assert.equal(list.find(c => c.id === stopped).title, "Vergleiche drei Druckereien");
  assert.ok(list.some(c => c.title === "Chat 11:11")); assert.ok(list.some(c => c.title === "WhatsApp Gast 4915100000000"));
  assert.equal((await get("/anthropic/conversations/" + stopped)).body.title, "Vergleiche drei Druckereien");
  assert.equal((await sql("SELECT title FROM lukas_conversations WHERE id=$1", [stopped])).rows[0].title, "Chat 09:12");

  await sql("ALTER TABLE lukas_goals RENAME TO lukas_goals_away");
  for (const path of ["/lukas/prompt-suggestions", "/lukas/plugin-use"]) {
    const failed = await get(path); assert.equal(failed.status, 503); assert.ok(!JSON.stringify(failed.body).includes("lukas_goals"));
  }
  // Throttle reads before a failed database is consulted again.
  let blocked;
  for (let i=0; i<=90; i++) {
    const response=await get("/lukas/prompt-suggestions");
    if (response.status===429) { blocked=response; break; }
    assert.equal(response.status,503);
  }
  assert.equal(blocked?.status,429);
  assert.deepEqual(blocked.body,{code:"FEED_RATE",error:"Too many requests. Try again shortly."});
  assert.equal((await get("/lukas/plugin-use")).status,429);
  assert.equal(requests.length,3);
  console.log("PASS prompt suggestions: unfinished work, usable connections, kept GitHub answers, readable names.");
} finally {
  globalThis.fetch = realFetch;
  server?.close(); await m?.pool.end().catch(() => {}); await fixture?.close?.(); rmSync(dir, { recursive: true, force: true });
}
