// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Motion videos: what the script may claim, what a film document may contain, which model may work,
 * and the way from the address to the stored file. Model, camera and encoder are stand-ins here. The
 * real camera is tested in services/browser/film.test.mjs, the real cut in scripts/motion-cut.test.mjs.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const world = globalThis.__motion = { calls: [], answers: [], film: null, spoken: [], cut: null, health: { film: 1 }, rows: [], fits: true, stop: false };
const stubs = {
  db: `export const attachments = { id: "id", conversationId: "c", messageId: "m", origin: "o" };
    export const db = { transaction: async run => run({ insert: () => ({ values: v => ({ returning: async () => { globalThis.__motion.rows.push(v); return [{ id: 7 }]; } }) }) }) };`,
  logger: "export const logger = { info() {}, warn() {}, error() {} };",
  "browser-service": `const w = globalThis.__motion;
    export const browserServiceConfigured = () => !!w.health;
    export const browserServiceCall = async (what, input) => what === "healthz" ? w.health : what === "study" ? w.study(input) : w.film(input);`,
  "model-client": `const w = globalThis.__motion;
    export const isTruncated = r => r.finishReason === "length";
    export const callLukasModel = async input => { w.calls.push(input); const a = w.answers.shift(); return typeof a === "string" ? { content: a, finishReason: "stop" } : a; };`,
  "attachment-video": `const w = globalThis.__motion;
    export const CHUNKED_VIDEO = "@chunks", MAX_UPLOAD_BYTES = 1000; export const sha256 = () => "hash";
    export const reserveVideoSpace = async () => w.fits; export const storeVideo = async () => { w.chunked = true; };`,
  "direct-spend": "export const reserveDirectAttempt = async () => {};",
  "motion-cut": `import { writeFile } from "node:fs/promises"; const w = globalThis.__motion;
    export const speechSamples = async () => new Float32Array(4800);
    export const cutFilm = async o => { w.cut = o; const first = await o.shoot(0, 30); w.first = first; o.progress(1); const path = o.dir + "/film.mp4"; await writeFile(path, "film"); return { path, size: 4 }; };`,
  "video-frames": `export const resolveFfmpeg = () => "/usr/bin/ffmpeg";`,
  "emergency-stop-state": "export const emergencyStopActive = () => globalThis.__motion.stop;",
  "media-capacity": `export { ReviewQueue } from "real"; export const scratchAvailable = async () => true;`,
};
const dir = mkdtempSync(join(process.cwd(), ".motion-check-"));
let m;
try {
  await build({ stdin: { contents: `export * from "./src/lib/motion-video"; export * from "./src/lib/motion-script"; export * from "./src/lib/motion-sound"; export * from "./src/lib/motion-prompts"; export { selectTools } from "./src/lib/tool-selection"; export { LUKAS_TOOLS } from "./src/lib/lukas-tool-catalog"; export { motionVideoMessages as de } from "./src/locales/de";`, resolveDir: process.cwd() },
    outfile: join(dir, "b.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent", packages: "external",
    plugins: [{ name: "stubs", setup(b) {
      b.onResolve({ filter: /^real$/ }, () => ({ path: join(process.cwd(), "src/lib/media-capacity.ts") }));
      b.onResolve({ filter: /.*/ }, a => { const name = a.path === "@workspace/db" ? "db" : a.path.split("/").pop(); return Object.hasOwn(stubs, name) && a.path !== "real" ? { path: name, namespace: "stub" } : undefined; });
      b.onLoad({ filter: /.*/, namespace: "stub" }, a => ({ contents: stubs[a.path], resolveDir: process.cwd() }));
    } }] });
  m = await import(pathToFileURL(join(dir, "b.mjs")));
} finally { rmSync(dir, { recursive: true, force: true }); }

// --- What a script may say ---
const page = { url: "https://beispiel.de/", title: "Bäckerei Beispiel", text: "Wir backen seit 1912 in Essen.\nBrot ab 3,90 €. „Jeden Morgen frisch“ aus dem Steinofen." };
const scene = (start, end, more = {}) => ({ start, end, text: ["Jeden Morgen frisch"], picture: "Ein Brot dreht sich ins Licht", transition: "", voice: "", facts: [], ...more });
const draft = (scenes, more = {}) => JSON.stringify({ title: "Frisch", language: "de", idea: "Der Morgen", look: { background: "#fff" }, scenes, sound: { mood: "warm", tempo: 96, cues: [{ at: 1, kind: "whoosh" }, { at: 99, kind: "boom" }] }, ...more });
const good = [scene(0, 4, { facts: [{ page: 1, quote: "Jeden Morgen frisch" }] }), scene(4, 8, { text: ["Seit 1912"], facts: [{ page: 1, quote: "seit 1912 in Essen" }] }), scene(8, 12, { text: ["Brot ab 3,90 €", "beispiel.de"] })];
const read = (scenes, seconds = 12) => m.readScript("Here it is:\n```json\n" + draft(scenes) + "\n```", seconds);
const problems = (scenes, brief = "", voice = true) => m.scriptProblems(read(scenes), [page], brief, voice);
assert.deepEqual(problems(good), [], "quotes with other quotation marks and numbers from the page hold");
assert.match(problems([...good, scene(12, 16, { text: ["500 Kunden"] })]).join(), /number 500/, "an invented number is refused");
assert.deepEqual(problems([...good, scene(12, 16, { text: ["500 Kunden"] })], "Nenne unsere 500 Kunden"), [], "a number from the order is allowed");
assert.match(problems([scene(0, 4, { facts: [{ page: 1, quote: "Beste Bäckerei Deutschlands" }] }), ...good]).join(), /not on page 1/);
assert.match(problems([scene(0, 4, { facts: [{ page: 9, quote: "Jeden Morgen frisch" }] }), ...good]).join(), /not on page 9/);
assert.match(problems([scene(0, 4, { voice: "Sieben schnelle Worte und noch viel mehr als in vier Sekunden passen wuerden" }), ...good]).join(), /spoken words/);
assert.match(problems([scene(0, 4, { text: ["Frisch 🥖"] }), ...good]).join(), /no emojis/);
assert.match(problems(good.slice(0, 2)).join(), /Fewer than 3/);
assert.equal(problems([scene(0, 4, { text: ["1", "Bestellen"] }), scene(4, 8, { text: ["2", "Abholen"] }), good[2]]).length, 0, "numbered steps are no claim");
assert.equal(m.readScript("no json", 12), null);
const stretched = read(good, 30);
assert.equal(stretched.scenes.at(-1).end, 30, "the ordered length holds");
assert.deepEqual(stretched.scenes.map(s => s.start), [0, 10, 20]);
assert.deepEqual(stretched.sound.cues, [{ at: 2.5, kind: "whoosh" }], "a cue after the end is dropped");

// --- What a film document may contain ---
const html = (body = "") => `<!doctype html><html><head><style>@keyframes a{to{opacity:1}}</style></head><body><img src="asset:logo" width=9>${body}</body></html>`;
const film = (body, assets = ["logo"]) => m.filmProblems(html(body), assets).join("\n");
assert.equal(film(""), "");
for (const [body, reason] of [['<img src="https://x.example/a.png">', /external address/], ["<style>a{background:url(//x.example/a)}</style>", /external address in CSS/], ["<style>@import 'x'</style>", /@import/],
  ["<iframe></iframe>", /loads or embeds/], ["<script>fetch('/x')</script>", /network call/], ["<script>requestAnimationFrame(a)</script>", /timer/], ["<script>Math.random()</script>", /random/], ["<b>🚀</b>", /emoji/], ["<img src='asset:photo'>", /asset:photo does not exist/]])
  assert.match(film(body), reason);
assert.match(m.filmProblems("<!doctype html><html><p>still</p></html>", []).join(), /Nothing moves/);
assert.equal(film('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), "", "the SVG namespace is no request");
assert.equal(m.filmIn("Sure!\n```html\n" + html() + "\n```\nDone"), html());
assert.equal(m.filmIn("READY"), null);
const times = m.sampleTimes(stretched.scenes);
assert.deepEqual(times.middle, [6, 16, 26]); assert.ok(times.all.length <= 16 && times.all.includes(10.12));

// --- Sound ---
const sound = { mood: "driving", tempo: 120, cues: [{ at: 0.5, kind: "whoosh" }, { at: 1, kind: "hit" }] };
const [one, two, quiet] = await Promise.all([m.composeSound(sound, 2, []), m.composeSound(sound, 2, []), m.composeSound({ mood: "calm", tempo: 80, cues: [] }, 2, [{ at: 0.5, samples: new Float32Array(48000).fill(0.4) }])]);
assert.equal(one.length, 2 * 48000 * 4); assert.ok(one.equals(two), "the same script sounds the same");
const level = (b, from, to) => { let sum = 0, n = 0; for (let i = from * 48000 * 4; i < to * 48000 * 4; i += 4) { sum += Math.abs(b.readInt16LE(i)); n++; } return sum / n; };
assert.ok(level(one, 0.2, 1.5) > 500); assert.ok(level(quiet, 0.7, 1.3) > 4 * level(quiet, 0.05, 0.4), "the voice is in front");

// --- From the address to the file ---
const study = { ok: true, url: "https://www.beispiel.de/", titel: page.title, beschreibung: "", name: "Bäckerei Beispiel", sprache: "de", text: page.text, ueberschriften: [], farben: {}, schriften: [],
  links: [{ url: "https://www.beispiel.de/impressum", text: "Impressum" }, { url: "https://www.beispiel.de/produkte", text: "Unsere Produkte" }, { url: "https://www.beispiel.de/produkte/", text: "Produkte" }, { url: "https://www.beispiel.de/ueber-uns", text: "Über uns" }],
  ansicht: "data:image/jpeg;base64,AA==", logo: { alt: "Logo", hinter: "#fff", breite: 90, hoehe: 40, daten: "data:image/png;base64,TE9HTw==" }, bilder: [] };
const shots = (more = {}) => ({ ok: true, bilder: ["AA=="], befunde: [], fehler: [], ...more });
const opus = { provider: "anthropic", model: "claude-opus-5-6", profile: "general", reason: "test" };
const start = (more = {}) => {
  Object.assign(world, { calls: [], rows: [], cut: null, stop: false, fits: true, health: { film: 1 }, looks: [], visited: [],
    study: async ({ url, bilder }) => { world.visited.push(url); return url.includes("ueber-uns") ? Promise.reject(Error("down")) : { ...study, url, ...(bilder ? {} : { ansicht: undefined, logo: undefined }) }; },
    film: async input => { if (input.art === "bilder") return { ok: true, bilder: Array(input.bis - input.von).fill("AA==") }; world.looks.push(input); return shots(); }, answers: [draft(good), html(), "READY"], ...more });
};
const order = (input = {}, more = {}) => { const said = []; return m.motionVideoTool({ url: "www.beispiel.de", seconds: 12, voice: false, ...input }, { conversationId: 3, allow: async () => opus, signal: new AbortController().signal, progress: s => said.push(s), language: "de", ...more }).then(r => ({ ...JSON.parse(r), said })); };

start();
let done = await order();
assert.equal(done.status, "done", JSON.stringify(done));
assert.equal(done.credit, "Skript, Ausführung und Schnitt: L.U.K.A.S. mit Claude Opus 5.6");
assert.deepEqual(world.rows[0].origin, { by: "lukas", kind: "motion-video", script: "Claude Opus 5.6", film: "Claude Opus 5.6", cut: "L.U.K.A.S.", source: "beispiel.de", seconds: 12, format: "9:16", cuts: [4, 8] });
assert.equal(world.rows[0].filename, "beispiel-de-motion.mp4"); assert.equal(world.rows[0].messageId, undefined);
assert.deepEqual(world.visited, ["https://www.beispiel.de/", "https://www.beispiel.de/produkte", "https://www.beispiel.de/ueber-uns"], "offer pages, not the imprint, each once");
assert.equal(world.calls.length, 3); assert.ok(world.calls.every(c => c.route.model === "claude-opus-5-6" && c.allowFallback === false), "one named model, never a silent replacement");
assert.ok(world.looks[0].html.includes("data:image/png;base64,TE9HTw==") && !world.looks[0].html.includes("asset:"), "the camera gets the picture itself");
assert.equal(world.cut.frames, 360); assert.equal(world.cut.width, 1080); assert.match(world.cut.credit, /AI-generated.*Claude Opus 5\.6/);
assert.match(done.said.join("|"), /Webseite.*Drehbuch.*Animation.*Probebilder.*Musik.*Aufnahme/);

start({ answers: [draft([scene(0, 4, { text: ["9000 Filialen"] }), ...good]), draft(good), html(), html("<p>besser</p>")] });
done = await order({ format: "16:9" });
assert.equal(done.status, "done"); assert.match(world.calls[1].messages.at(-1).content, /number 9000/); assert.equal(done.corrections, 1); assert.equal(world.cut.width, 1920);

start({ answers: Array(3).fill(draft([scene(0, 4, { text: ["9000 Filialen"] }), ...good])) });
done = await order(); assert.equal(done.status, "failed"); assert.equal(world.cut, null, "an unproven claim never becomes a film");

start({ answers: [draft(good), html("<iframe></iframe>"), html(), "READY"] });
done = await order(); assert.equal(done.status, "done"); assert.equal(world.looks.length, 1, "a document that loads something never reaches the camera");
start({ answers: [draft(good), ...Array(4).fill(html("<iframe></iframe>"))] });
done = await order(); assert.equal(done.status, "failed"); assert.equal(world.cut, null);
start({ answers: [draft(good), html(), html(), html()], film: async i => i.art === "bilder" ? { ok: true, bilder: Array(i.bis - i.von).fill("AA==") } : (world.looks.push(i), shots({ befunde: [{ zeit: 2.4, art: "abgeschnitten", text: "Jeden Morgen" }] })) });
done = await order(); assert.equal(done.status, "done"); assert.equal(done.corrections, 2, "text at the edge gets a second correction, then the film stands");
start({ answers: [draft(good), html(), "READY"], film: async i => i.art === "bilder" ? { ok: false, bilder: [] } : shots() });
done = await order(); assert.equal(done.reason, m.de.recordingFailed);

// Nobody allowed a model: material for a script, no film and no model call.
start(); done = await order({}, { allow: async () => null });
assert.equal(done.status, "script_only"); assert.equal(world.calls.length, 0); assert.ok(done.material[0].text.includes("1912"));
start(); done = await order({}, { allow: async () => undefined }); assert.equal(done.reason, m.de.noModel);
for (const [health, reason] of [[null, m.de.noBrowser], [{}, m.de.oldBrowser]]) { start({ health }); done = await order({}, { allow: () => assert.fail("asked although it cannot work") }); assert.equal(done.reason, reason); }
start({ fits: false }); done = await order(); assert.equal(done.reason, m.de.storageFull);
start({ stop: true }); done = await order(); assert.equal(done.reason, m.de.emergencyStop); assert.equal(world.calls.length, 0);
start({ answers: [{ content: "", finishReason: "refusal" }] }); done = await order(); assert.equal(done.reason, m.de.refused("Claude Opus 5.6"));
start({ answers: [{ content: "{", finishReason: "length" }] }); done = await order(); assert.equal(done.reason, m.de.truncated);
for (const url of ["", "file:///etc/passwd", "https://user:pass@beispiel.de", "localhost"]) { start(); done = await order({ url }); assert.equal(done.reason, m.de.badAddress, url); assert.equal(world.visited.length, 0); }
const stop = new AbortController();
start({ study: async () => { stop.abort(); return study; } });
await assert.rejects(order({}, { signal: stop.signal }), { name: "AbortError" }); assert.equal(world.calls.length, 0);

// --- Lukas finds the tool ---
const offered = text => m.selectTools(m.LUKAS_TOOLS, text).map(t => t.function.name).includes("motion_video");
for (const text of ["Mach ein Motion-Video aus https://beispiel.de", "Erstelle ein Erklärvideo für unsere Firma", "Make a promo video about our product", "Ich brauche ein Video für die Webseite beispiel.de"]) assert.ok(offered(text), text);
for (const text of ["Was siehst du in dem Video?", "Öffne beispiel.de und lies die Preise", "Mach mir ein Bild von einem Hund"]) assert.ok(!offered(text), text);
console.log("Motion videos OK");
