// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that Lukas SEEs the page — not just gets her text. The difference is not cosmetic. browser_do
 * provides text and a list of controls; what is not a good idea is everything rare: a cookie banner
 * across the button, an overlay, a red error message next to the field, a button that is in the DOM
 * but is grayed out. That's exactly why the operation of other pages fails, and that's where an
 * image helps. Three things have to come together for it, and none of them goes without saying: 1. A
 * 40,000-character Base64 string is not a picture for the model, but Muell — and costs more than the
 * picture. 2 The router must then choose a model with eyes. Old images have to come out again. Ten
 * clicks would otherwise be ten images in context — nine of them showing a state that no longer
 * exists. The REAL run of lukas-brain is tested: model client and tool layer are dummies, the router
 * and the image storage are real.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".augen-check-"));
const out = join(dir, "brain.mjs");
const mocks = join(dir, "attrappen.mjs");
const storage = resolve("src/lib/image-storage.ts");

/*
 * Important: executeLukasTool calls the REAL merkeBild — just like browser_do does. If it was
 * rebuilt, the test tested nothing but its own invention.
 */
writeFileSync(
  mocks,
  `import { merkeBild } from ${JSON.stringify(storage)};

globalThis.__aufrufe = [];

export async function allLukasTools() { return [{type:"function",function:{name:"browser_do"}}]; }
export async function executeLukasTool(name, input, ctx) {
  if (name === 'browser_do') {
    merkeBild(ctx.conversationId, 'Bildschirmfoto von https://higgsfield.ai/login', 'BILDDATEN' + globalThis.__aufrufe.length);
    return 'Alle Schritte durch — jetzt auf: Higgsfield (https://higgsfield.ai/login)';
  }
  return 'ok';
}
export async function buildSystemPrompt() { return 'System'; }
// Persistence is outside this vision-routing regression. A build must never
// write fixture conversation 4711 into the deployment's configured database.
export async function withWorkProgress(_scope, _task, fn) { return fn(); }
export function workProgressContext() { return ''; }
export function workProgressTask(task) { return task; }
export function workProgressStatus() {}
export async function planWorkBatch() {}
export async function probeWorkLease() { throw Error("Unexpected lease in vision check"); }
export async function refreshKnowledgeRead() { throw Error("Unexpected refresh in vision check"); }
export async function startWorkStep() {}
export async function finishWorkStep() {}
export async function mitVerbrauchsAuftrag(_quelle, _conversationId, fn) { return fn(); }
export function markiereAuftrag() {}
export function auftragsStatus() {}
export async function recordEmotion() {}
export async function fuehleWerkzeug() {}
export async function merkeErfahrung() { globalThis.__learned = true; }
export function recordDebugEvent() {}
export const logger = { info() {}, warn() {}, error() {}, debug() {} };
export async function renderLukasVoice({ draft }) { return draft; }

/*
 * Record model input. Two browser actions make it possible to verify removal of the older screenshot.
 */
export async function callLukasModel({ route, messages, allowFallback }) {
  globalThis.__aufrufe.push({ route, allowFallback, messages: JSON.parse(JSON.stringify(messages)) });
  const runde = globalThis.__aufrufe.length;
  if (runde <= 2) {
    return {
      content: '',
      toolCalls: [{ id: 't' + runde, name: 'browser_do', arguments: globalThis.__invalid ?? JSON.stringify({ sitzung: 'higgsfield', schritte: [{ art: 'klicke', wahl: 'Anmelden ' + runde }] }) }],
      usage: { input: 100, output: 10 },
    };
  }
  return { content: 'Ich sehe die Anmeldemaske.', toolCalls: [], usage: { input: 100, output: 10 } };
}
export async function callOpenAI() { return { content: '', toolCalls: [] }; }
`,
);

await build({
  entryPoints: ["src/lib/lukas-brain.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        // Router and image storage remain ECHT – they are the subject of the examination.
        b.onResolve(
          { filter: /(^|\/)(lukas-tools|system-prompt|emotion-engine|logger|debug-log|model-client|voice-renderer|learning|work-progress|usage-job)$/ },
          () => ({ path: mocks }),
        );
      },
    },
  ],
  logLevel: "silent",
});

const { runLukasTurn } = await import(`file://${out}`);

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

globalThis.__aufrufe = [];
const answer = await runLukasTurn({
  history: [{ role: "user", content: "Melde dich bei Higgsfield an." }],
  userText: "Melde dich bei Higgsfield an.",
  conversationId: 4711,
});
rmSync(dir, { recursive: true, force: true });

const calls = globalThis.__aufrufe;
check("Then the answer comes to a response.", typeof answer === "string" && answer.length > 0);
check("and needs three rounds of models for this", calls.length === 3);

// The image lands as an image in the process • Strategie ÷ — -
const imageParts = (messagesValue) =>
  messagesValue
    .filter((m) => Array.isArray(m.content))
    .flatMap((m) => m.content)
    .filter((t) => t?.type === "image_url");

const second = calls[1].messages;
check(
  "After the click, Lukas sees a picture",
  imageParts(second).length === 1,
);
check(
  "and it is a JPEG as a data URL, not base64 text in a tool result",
  imageParts(second)[0]?.image_url?.url?.startsWith("data:image/jpeg;base64,"),
);
check(
  "The Base64 data is NOT in the text – it would only be more expensive garbage",
  !JSON.stringify(second.filter((m) => m.role === "tool")).includes("BILDDATEN"),
);
check(
  "the image message is AFTER the tool result (otherwise the API rejects the call)",
  second.findIndex((m) => Array.isArray(m.content) && m.content.some((t) => t?.type === "image_url")) >
    second.findIndex((m) => m.role === "tool"),
);

// The router switches to a model with eyes
check(
  "The first round does not need a picture model",
  calls[0].route.profile !== "vision",
);
check(
  "from the first picture, but already",
  calls[1].route.profile === "vision" && calls[2].route.profile === "vision",
);

// ++
const third = calls[2].messages;
check(
  "The second click is just one picture in context, not two.",
  imageParts(third).length === 1,
);
// The image from the second round of tools bears the identifier BILDDATEN2 (the dummy counts the
// model calls); the image from the first BILDDAten1.
check(
  "The new, not the overtaken",
  imageParts(third)[0]?.image_url?.url?.endsWith("BILDDATEN2"),
);
check(
  "The old man's line remains so that it remains visible that he has looked",
  JSON.stringify(third).includes("Bild entfernt"),
);

// The filing itself is
const { merkeBild: recordImage, nimmBilder: takeImages, entwerteAlteBilder: invalidateOldImages, BILD_MARKE: IMAGE_MARKER, bildschirmfotoErlaubt: screenshotAllowed } = await import(
  `file://${await (async () => {
    const d2 = mkdtempSync(join(process.cwd(), ".augen-check2-"));
    const o2 = join(d2, "ablage.mjs");
    await build({ entryPoints: [storage], bundle: true, format: "esm", platform: "node", outfile: o2, logLevel: "silent" });
    return o2;
  })()}`
);

// At most two images per round — each costing around 2,500 tokens.
for (let i = 0; i < 5; i++) recordImage(1, "q" + i, "D" + i);
const fetched = takeImages(1);
check("Not more than two images per round", fetched.length === 2);
check("And then the youngest", fetched[1].datenUrl.endsWith("D4"));
check("There is nothing more to pick up twice – otherwise it would be twice in context", takeImages(1).length === 0);
check("Without Conversation ID, nothing is noticed", (recordImage(undefined, "q", "D"), takeImages(undefined).length === 0));
check("Not even an empty picture", (recordImage(2, "q", ""), takeImages(2).length === 0));

// Anna’s own attachments are NOT tool images and are not allowed to fly away.
const historyValue = [
  { role: "user", content: [{ type: "text", text: "Was steht auf dem Foto?" }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,ANNA" } }] },
  { role: "user", content: [{ type: "text", text: `Bildschirmfoto${IMAGE_MARKER}` }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,WERKZEUG" } }] },
];
invalidateOldImages(historyValue);
check(
  "Anna's own picture remains in the course",
  historyValue[0].content.some((t) => t.type === "image_url"),
);
check(
  "The tool image, however, does not",
  !historyValue[1].content.some((t) => t.type === "image_url"),
);

for (const rest of (await import("node:fs")).readdirSync(process.cwd()).filter((n) => n.startsWith(".augen-check")))
  rmSync(join(process.cwd(), rest), { recursive: true, force: true });

// Scoped runs use the same loop with an explicit tool and provider boundary.
for (const invalid of [undefined, "{", "null", "[]"]) {
  globalThis.__aufrufe = [];
  globalThis.__learned = false;
  globalThis.__invalid = invalid;
  process.env.LUKAS_MODEL_GENERAL = "local:fixture";
  let executed = 0;
  await runLukasTurn({
    userText: "Test", history: [{ role: "user", content: "Test" }],
    systemPromptOverride: "Test", profil: "general",
    tools: [{ type: "function", function: { name: "browser_do" } }],
    scopedExecutor: async () => { executed++; return "ok"; },
  });
  check("Only valid calls", executed === (invalid ? 0 : 2));
  check("No learning track", !globalThis.__learned);
  check("Fixed model route", globalThis.__aufrufe.length === 3 &&
    globalThis.__aufrufe.every(a => a.allowFallback === false && a.route.model === "fixture"));
}

// Data protection: disabled, in full or per domain (subdomains included).
delete process.env.LUKAS_BROWSER_BILDER; delete process.env.LUKAS_BROWSER_BILDER_SPERRE;
check("without adjustment, the image may be", screenshotAllowed("https://shop.example/warenkorb"));
process.env.LUKAS_BROWSER_BILDER_SPERRE = "bank.example, *.intern.example";
check("blocked domain does not get a picture", !screenshotAllowed("https://bank.example/konto"));
check("No subdomain either", !screenshotAllowed("https://online.bank.example/login"));
check("Wildcard Writing Appears", !screenshotAllowed("https://wiki.intern.example/"));
check("Similar name is not blocked", screenshotAllowed("https://notbank.example/"));
check("unreadable address in case of doubt without picture", !screenshotAllowed("kaputt"));
process.env.LUKAS_BROWSER_BILDER = "aus";
check("Never completely shut down", !screenshotAllowed("https://shop.example/"));
delete process.env.LUKAS_BROWSER_BILDER; delete process.env.LUKAS_BROWSER_BILDER_SPERRE;

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Eyes: the screen photo arrives as a picture, the router switches to a model with eyes, old pictures fly out, screen photos can be switched off completely or per domain.",
);
