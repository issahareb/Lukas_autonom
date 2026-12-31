// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check where Lukas' answers have disappeared and that the pure output layer does not send the full
 * private context a second time. Two invariants are recorded here: 1. Soul, Memories, Goals and
 * Diary are not retransmitted. 3.If the polish fails anyway, the finished draft goes out.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".ausgabe-check-"));
const out = join(dir, "voice.mjs");

const mock = join(dir, "attrappe.mjs");
writeFileSync(
  mock,
  `globalThis.__gesendet = [];
globalThis.__sollScheitern = false;
export const openai = {
  responses: {
    create: async (req) => {
      globalThis.__gesendet.push(req);
      if (globalThis.__sollScheitern) {
        throw new Error("400 No tool output found for function call");
      }
      return { output: [], output_text: globalThis.__rewrite ?? "Poliert.", status: "completed" };
    },
  },
};
export const logger = { info() {}, warn() {}, error() {} };
`,
);

await build({
  entryPoints: ["src/lib/ai/voice-renderer.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/integrations-openai-ai/fetch": new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname, "@workspace/integrations-openai-ai": mock },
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

const { renderLukasVoice } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const historyWithTool = [
  { role: "system", content: "Du bist Lukas." },
  { role: "user", content: "Schau dir die Seite an." },
  {
    role: "assistant",
    content: null,
    tool_calls: [
      { id: "call_1", type: "function", function: { name: "browse_page", arguments: '{"url":"https://x.test"}' } },
    ],
  },
  { role: "tool", tool_call_id: "call_1", content: "Seiteninhalt …" },
  { role: "assistant", content: "Ich habe sie gelesen." },
];

const privateFullContext = [
  "SOUL_SECRET_MARKER",
  "MEMORY_MARKER",
  "DIARY_MARKER",
  "GOAL_MARKER",
].join("\n");

globalThis.__gesendet = [];
globalThis.__sollScheitern = false;

// This regression checks the explicitly activated polish path.
process.env.LUKAS_VOICE_POLISH = "true";
const answer = await renderLukasVoice({
  systemPrompt: privateFullContext,
  conversation: historyWithTool,
  draft: "Die Seite zeigt drei Clips. Quelle B ist noch unsicher.",
});

check("Exactly one call was made", globalThis.__gesendet.length === 1);

const req = globalThis.__gesendet[0] ?? {};
const serialised = JSON.stringify(req);
const inputValue = JSON.stringify(req.input ?? []);

check("The call has no tools", !req.tools || req.tools.length === 0);
check("and therefore also NOT a function_call", !inputValue.includes("function_call"));
check("and no function_call_output", !inputValue.includes("function_call_output"));
check("The draft is still in it", inputValue.includes("Die Seite zeigt drei Clips"));
check("The uncertainty of the draft is in it", inputValue.includes("Quelle B ist noch unsicher"));
check("and dialogue also", inputValue.includes("Schau dir die Seite an"));
check("The visible identity of Lukas remains firm", inputValue.includes("sichtbare Identitaet ist Lukas"));
check("The output layer must not invent", inputValue.includes("Erfinde nichts"));
check("the draft is treated as content only", inputValue.includes("zu formulierenden Inhalt"));
check("Soul is not sent a second time", !serialised.includes("SOUL_SECRET_MARKER"));
check("Memories are not sent a second time", !serialised.includes("MEMORY_MARKER"));
check("Diary is not sent a second time", !serialised.includes("DIARY_MARKER"));
check("Targets are not sent a second time", !serialised.includes("GOAL_MARKER"));
check("A rewrite without the facts or uncertainty cannot replace the draft",
  answer === "Die Seite zeigt drei Clips. Quelle B ist noch unsicher.");
const protectedDraft = "INV-143 shows a total of 8.50 EUR. Source B is unverified. https://a.example.invalid/9";
for(const bad of [
  protectedDraft.replace("8.50", "850"),
  protectedDraft.replace("EUR", "USD"),
  protectedDraft.replace("unverified","verified"),
  protectedDraft.replace("INV-143","INV-144"),
  protectedDraft.replace("a.example","b.example"),
  protectedDraft+" I sent the email.",
  "All done.",
]) {
  globalThis.__rewrite=bad;
  const guarded=await renderLukasVoice({systemPrompt:privateFullContext,conversation:historyWithTool,draft:protectedDraft});
  check("Lost facts, invented effects and altered evidence are rejected",guarded===protectedDraft);
}
globalThis.__rewrite="Die Seite zeigt drei Clips. Quelle B ist noch unsicher.";
const improved=await renderLukasVoice({systemPrompt:privateFullContext,conversation:historyWithTool,
  draft:"Die Seite zeigt drei Clips. Die Seite zeigt drei Clips. Quelle B ist noch unsicher."});
check("Removing genuine redundancy while retaining information is allowed",improved===globalThis.__rewrite);
delete globalThis.__rewrite;

// If the call fails, the answer must NOT be lost.
globalThis.__gesendet = [];
globalThis.__sollScheitern = true;

const anyway = await renderLukasVoice({
  systemPrompt: privateFullContext,
  conversation: historyWithTool,
  draft: "Die Seite zeigt drei Clips. Quelle B ist noch unsicher.",
});
check("If there is a mistake, the draft goes out", globalThis.__gesendet.length===1 && anyway === "Die Seite zeigt drei Clips. Quelle B ist noch unsicher.");

// Without a draft, there is nothing to formulate — and no appeal.
globalThis.__gesendet = [];
globalThis.__sollScheitern = false;
const leer = await renderLukasVoice({
  systemPrompt: privateFullContext,
  conversation: historyWithTool,
  draft: "   ",
});
check("without draft no response", leer === "");
check("And not an unneeded appeal.", globalThis.__gesendet.length === 0);

if (errorValue > 0) process.exit(1);
console.log("OK — output layer: no tool elements and no private full context in the second call; response is never lost.");
