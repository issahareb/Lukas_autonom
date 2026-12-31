#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Lets the core of the app talk to a real Lukas server: fresh local database, simulated
 * model, no key and no outside service. Needs `npm run build` first, and Swift 6.
 *
 *   node apps/ios/scripts/live-check.mjs
 *   node apps/ios/scripts/live-check.mjs --cloud        the hosted Lukas (services/cloud) instead
 *   node apps/ios/scripts/live-check.mjs -- <command>   runs another command beside that server
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createHttp2Server } from "node:http2";
import { createServer as createSocket } from "node:net";
import { createInterface } from "node:readline";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const flags = process.argv.slice(2, process.argv.indexOf("--") < 0 ? undefined : process.argv.indexOf("--"));
// --store: the service as the public listing needs it, without private invitations.
const hosted = flags.includes("--cloud"), store = flags.includes("--store");
const code = randomBytes(24).toString("hex");
const folder = await mkdtemp(join(tmpdir(), "lukas-app-"));

const model = createServer((request, response) => {
  let raw = "";
  request.on("data", (piece) => { raw += piece; });
  request.on("end", async () => {
    // Apple's device check: every device is new here.
    if (request.url.startsWith("/v1/query_two_bits")) return response.end("Failed to find bit state");
    if (request.url.startsWith("/v1/update_two_bits")) return response.end();
    if (request.url.endsWith("/models")) {
      return response.setHeader("content-type", "application/json").end(JSON.stringify({ object: "list", data: [{ id: "test-model", object: "model", max_model_len: 32768 }] }));
    }
    const { messages = [], tools = [], stream } = JSON.parse(raw || "{}");
    const asked = messages.findLastIndex((m) => m.role === "user");
    const question = JSON.stringify(messages[asked]?.content ?? "");
    // Calls the tool once per message: when asked, and again after the yes, like a real model.
    const wanted = "firmenwissen_speichern";
    // The hosted Lukas plans a job when somebody wants something every morning.
    const plan = question.includes("jeden Morgen") && !messages.slice(asked).some((m) => m.role === "tool") && tools.some((tool) => tool.function?.name === "plan_job")
      ? { name: "plan_job", arguments: JSON.stringify({ title: "Morgennachrichten", instruction: "Such die drei wichtigsten Nachrichten des Tages.", time: "07:00", days: [1, 2, 3, 4, 5], date: "" }) } : null;
    // One question with answers to tap, and the browser handed over with an address.
    const asks = (words, name, input) => question.includes(words) && !messages.slice(asked).some((m) => m.role === "tool") && tools.some((tool) => tool.function?.name === name)
      ? { name, arguments: JSON.stringify(input) } : null;
    const card = asks("Frag mich", "frage_betreiber", { fragen: [{ frage: "Welche Farbe soll die Einladung haben?", optionen: [{ text: "Eisblau", erklaerung: "ruhig und klar" }, "Orange"], empfohlen: 1 }, { frage: "Wann soll sie raus?", optionen: ["Heute", "Morgen"] }] })
      ?? asks("den Browser", "browser_uebergabe", { sitzung: "musterladen", grund: "Melde dich bitte im Musterladen an.", art: "anmeldung", seite: "https://shop.example/login" });
    const call = question.includes("Firmenwissen") && !messages.slice(asked).some((m) => m.role === "tool") && tools.some((tool) => tool.function?.name === wanted)
      ? { name: wanted, arguments: JSON.stringify({ titel: "Testpreis", inhalt: "Der Test kostet 1 Euro.", bereich: "angebot", oeffentlich: true }) } : plan ?? card;
    const answer = hosted && question.includes("zu frischem Brot") ? "Drei Ideen für dein Brot:\n\n• Ziegenkäse mit Honig und Rosmarin\n• Weiße Bohnen mit Zitrone und Olivenöl\n• Tomaten mit Basilikum und Meersalz\n\nIst dein Brot noch warm? Dann probier zuerst den Ziegenkäse."
      : hosted && question.includes("with fresh bread") ? "Three toppings to try:\n\n• Goat cheese with honey and rosemary\n• White beans with lemon and olive oil\n• Tomatoes with basil and sea salt\n\nIs your bread still warm? Try the goat cheese first."
      : "Hallo aus dem Testmodell. Größe und Umlaute kommen an.";
    const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
    const calls = call ? [{ index: 0, id: "call_1", type: "function", function: call }] : undefined;
    if (!stream) {
      const message = { role: "assistant", content: call ? null : answer, ...(calls ? { tool_calls: calls } : {}) };
      return response.setHeader("content-type", "application/json")
        .end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "test-model", choices: [{ index: 0, message, finish_reason: call ? "tool_calls" : "stop" }], usage }));
    }
    response.setHeader("content-type", "text/event-stream");
    const send = (choices, more = {}) => response.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "test-model", choices, ...more })}\n\n`);
    if (calls) send([{ index: 0, delta: { role: "assistant", tool_calls: calls }, finish_reason: null }]);
    else for (const word of answer.split(/(?<= )/)) {
      send([{ index: 0, delta: { content: word }, finish_reason: null }]);
      await new Promise((next) => setTimeout(next, question.includes("langsam") ? 300 : 10));
    }
    send([{ index: 0, delta: {}, finish_reason: calls ? "tool_calls" : "stop" }]);
    send([], { usage });
    response.end("data: [DONE]\n\n");
  });
});
await new Promise((ready) => model.listen(0, "127.0.0.1", ready));
const free = createServer();
await new Promise((ready) => free.listen(0, "127.0.0.1", ready));
const port = free.address().port;
await new Promise((done) => free.close(done));

// The mailbox of everybody: the code of the last mail lies in a file the tests can read.
const mailbox = join(folder, "code.txt");
const mails = createSocket((line) => {
  let text = "", inside = false;
  line.on("error", () => {});
  line.write("220 test\r\n");
  line.on("data", async (piece) => {
    text += piece;
    if (inside) {
      if (!text.includes("\r\n.\r\n")) return;
      await writeFile(mailbox, /\b\d{6}\b/.exec(text.slice(text.indexOf("\r\n\r\n")))?.[0] ?? "");
      inside = false; text = "";
      return line.write("250 ok\r\n");
    }
    for (let end; !inside && (end = text.indexOf("\r\n")) >= 0; text = text.slice(end + 2)) {
      const word = text.slice(0, 4).toUpperCase();
      inside = word === "DATA";
      line.write(inside ? "354 go\r\n" : word === "QUIT" ? "221 bye\r\n" : "250 ok\r\n");
    }
  });
});
await new Promise((ready) => mails.listen(0, "127.0.0.1", ready));

// The browser of Lukas: one invented page, whose field takes what is typed.
const shop = await Promise.all(["page", "typed"].map((name) => readFile(new URL(`./browser/${name}.jpg`, import.meta.url), "base64")));
const pages = new Map();
const browser = createServer((request, response) => {
  let raw = "";
  request.on("data", (piece) => { raw += piece; });
  request.on("end", () => {
    const reply = (value) => response.setHeader("content-type", "application/json").end(JSON.stringify(value));
    if (request.url === "/healthz") return reply({ status: "ok", walletProtocol: 2 });
    const { sitzung, an, stand, eingaben = [] } = JSON.parse(raw || "{}");
    const page = pages.get(sitzung) ?? { url: "about:blank", text: "", held: false, field: false };
    if (request.url === "/takeover") { page.held = an === true; if (an) pages.set(sitzung, page); }
    if (!pages.has(sitzung)) return reply({ ok: true, offen: false });
    if (request.url === "/control" && !page.held) return reply({ ok: false, abgelaufen: true });
    for (const input of eingaben) {
      if (input.art === "gehe") page.url = input.url;
      if (input.art === "klick") page.field = input.y < 0.6;
      if (input.art === "text" && page.field) page.text += input.text;
    }
    const base = { ok: true, offen: true, url: page.url, titel: "", arbeitet: false, uebernommen: page.held };
    if (page.url === "about:blank") return reply({ ...base, bild: null });
    const now = page.text ? "typed" : "page";
    reply({ ...base, breite: 393, hoehe: 620, stand: now, ...(now === stand ? { gleich: true } : { bild: shop[page.text ? 1 : 0] }), feld: page.held && page.field ? { art: "email", name: "E-Mail" } : null });
  });
});
await new Promise((ready) => browser.listen(0, "127.0.0.1", ready));

// Apple's side of the notifications: it knows every phone except the one that asks whether the key is good.
const apns = createHttp2Server();
apns.on("stream", (stream, headers) => {
  const probe = /^\/3\/device\/0+$/.test(headers[":path"]);
  stream.resume().on("end", () => { stream.respond({ ":status": probe ? 400 : 200 }); stream.end(probe ? JSON.stringify({ reason: "BadDeviceToken" }) : ""); });
});
await new Promise((ready) => apns.listen(0, "127.0.0.1", ready));

let received = 0;
const log = [], models = `http://127.0.0.1:${model.address().port}/v1`;
const basics = { PATH: process.env.PATH, HOME: folder, PORT: String(port) };
const database = hosted ? await (await import("../../../lib/db/pglite.mjs")).startPglite({ directory: join(folder, "pg") }) : undefined;
const server = spawn(process.execPath, hosted ? ["services/cloud/dist/server.mjs"] : ["scripts/start-local.mjs", "--embedded"], {
  cwd: root,
  env: hosted
    ? { ...basics, DATABASE_URL: database.url, LUKAS_CLOUD_APP: "digital.hareb.lukas", LUKAS_FAST_SERVERS: models,
        LUKAS_CLOUD_SMTP_URL: `smtp://127.0.0.1:${mails.address().port}`, LUKAS_CLOUD_MAIL_FROM: "L.U.K.A.S. <test@example.com>", ...(store ? { LUKAS_CLOUD_STORE: "1", LUKAS_CLOUD_OTHER_AI: "Local simulator" } : { LUKAS_CLOUD_OWNERS: "chef@example.com" }),
        LUKAS_CLOUD_NEWS_FROM: "L.U.K.A.S. <post@example.com>", LUKAS_CLOUD_NEWS_IMPRINT: "Test", LUKAS_CLOUD_ADDRESS: "https://lukas.example.com", LUKAS_CLOUD_SECRET: randomBytes(32).toString("base64"),
        LUKAS_CLOUD_APPLE_TEAM: "TEST", LUKAS_CLOUD_APPLE_KEY_ID: "TEST", LUKAS_CLOUD_APPLE_KEY: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }),
        LUKAS_CLOUD_GUEST_QUESTIONS: "2", LUKAS_CLOUD_JOBS: "on", LUKAS_CLOUD_DEVICECHECK_URL: models.replace(/\/v1$/, ""), LUKAS_CLOUD_PUSH_URL: `http://127.0.0.1:${apns.address().port}` }
    : { ...basics, LUKAS_PGLITE_DIR: join(folder, "pg"), LUKAS_API_TOKEN: code, LUKAS_PUSH_RELAY: "off", LUKAS_LOCAL_BASE_URL: models, LUKAS_LOCAL_MODEL: "test-model",
        LUKAS_BROWSER_URL: `http://127.0.0.1:${browser.address().port}`, LUKAS_BROWSER_TOKEN: "test",
        NODE_OPTIONS: `--import=${new URL("./trace-message.mjs", import.meta.url).href}` },
  stdio: ["ignore", "pipe", "pipe"],
});
// Only forward a fixed diagnostic. Never print the chat, headers or access code.
createInterface({ input: server.stdout }).on("line", (line) => {
  if (line === "[ios-test] message POST received") {
    received++;
    console.log(line);
  }
});
for (const stream of [server.stdout, server.stderr]) stream.on("data", (piece) => { log.push(String(piece)); if (log.length > 400) log.shift(); });
const stopped = new Promise((done) => server.once("close", done));

let result = 1;
try {
  const address = `http://127.0.0.1:${port}`;
  // A busy Mac on GitHub needs more than a minute to set up the embedded database.
  for (let attempt = 0; ; attempt++) {
    if (await fetch(`${address}/api/healthz`).then((r) => r.ok, () => false)) break;
    if (attempt > 480 || server.exitCode !== null) throw new Error(`The server did not start.\n${log.join("").slice(-4000)}`);
    await new Promise((next) => setTimeout(next, 500));
  }
  // A fresh Lukas shows his introduction instead of every page. The walk opens pages, so he knows his person already.
  if (!hosted) {
    const done = await fetch(`${address}/api/lukas/einrichtung/abschliessen`, {
      method: "POST", headers: { authorization: `Bearer ${code}`, "content-type": "application/json" }, body: JSON.stringify({ name: "Test" }),
    });
    if (!done.ok) throw new Error(`The introduction could not be finished: ${done.status}`);
  }
  const local = "127.0.0.1,localhost";
  const names = hosted ? { LUKAS_TEST_CLOUD: address, LUKAS_TEST_MAIL: mailbox } : { LUKAS_TEST_SERVER: address, LUKAS_TEST_CODE: code };
  result = await new Promise((done, fail) => {
    const own = process.argv.indexOf("--");
    const [command, ...args] = own >= 0 ? process.argv.slice(own + 1)
      : ["swift", "test", "--package-path", "apps/ios/LukasKit", "--filter", hosted ? "HostedServer" : "LiveServer", ...process.argv.slice(2).filter((word) => word !== "--cloud" && word !== "--store")];
    const tests = spawn(command, args, {
      cwd: root, stdio: "inherit",
      // xcodebuild hands variables with the prefix on to the tests in the simulator.
      env: { ...process.env, NO_PROXY: local, no_proxy: local, ...names, ...Object.fromEntries(Object.entries(names).map(([name, value]) => [`TEST_RUNNER_${name}`, value])) },
    });
    tests.once("error", fail);
    tests.once("close", done);
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  server.kill("SIGTERM");
  await stopped;
  if (!hosted) console.log(`[ios-test] message POSTs received by the local API: ${received}`);
  await database?.stop();
  model.closeAllConnections();
  model.close();
  mails.close();
  browser.close();
  apns.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 3 });
}
process.exitCode = result ?? 1;
