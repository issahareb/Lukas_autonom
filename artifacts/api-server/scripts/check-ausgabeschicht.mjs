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

const attrappe = join(dir, "attrappe.mjs");
writeFileSync(
  attrappe,
  `globalThis.__gesendet = [];
globalThis.__sollScheitern = false;
export const openai = {
  responses: {
    create: async (req) => {
      globalThis.__gesendet.push(req);
      if (globalThis.__sollScheitern) {
        throw new Error("400 No tool output found for function call");
      }
      return { output: [], output_text: "Poliert.", status: "completed" };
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
  alias: { "@workspace/integrations-openai-ai": attrappe },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe }));
      },
    },
  ],
  logLevel: "silent",
});

const { renderLukasVoice } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const verlaufMitWerkzeug = [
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

const privaterVollkontext = [
  "SOUL_SECRET_MARKER",
  "MEMORY_MARKER",
  "DIARY_MARKER",
  "GOAL_MARKER",
].join("\n");

globalThis.__gesendet = [];
globalThis.__sollScheitern = false;

// This regression checks the explicitly activated polish path.
process.env.LUKAS_VOICE_POLISH = "true";
const antwort = await renderLukasVoice({
  systemPrompt: privaterVollkontext,
  conversation: verlaufMitWerkzeug,
  draft: "Die Seite zeigt drei Clips. Quelle B ist noch unsicher.",
});

pruefe("Exactly one call was made", globalThis.__gesendet.length === 1);

const req = globalThis.__gesendet[0] ?? {};
const serialisiert = JSON.stringify(req);
const eingabe = JSON.stringify(req.input ?? []);

pruefe("The call has no tools", !req.tools || req.tools.length === 0);
pruefe("and therefore also NOT a function_call", !eingabe.includes("function_call"));
pruefe("and no function_call_output", !eingabe.includes("function_call_output"));
pruefe("The draft is still in it", eingabe.includes("Die Seite zeigt drei Clips"));
pruefe("The uncertainty of the draft is in it", eingabe.includes("Quelle B ist noch unsicher"));
pruefe("and dialogue also", eingabe.includes("Schau dir die Seite an"));
pruefe("The visible identity of Lukas remains firm", eingabe.includes("sichtbare Identitaet ist Lukas"));
pruefe("The output layer must not invent", eingabe.includes("Erfinde nichts"));
pruefe("the draft is treated as content only", eingabe.includes("zu formulierenden Inhalt"));
pruefe("Soul is not sent a second time", !serialisiert.includes("SOUL_SECRET_MARKER"));
pruefe("Memories are not sent a second time", !serialisiert.includes("MEMORY_MARKER"));
pruefe("Diary is not sent a second time", !serialisiert.includes("DIARY_MARKER"));
pruefe("Targets are not sent a second time", !serialisiert.includes("GOAL_MARKER"));
pruefe("The polished answer comes back", antwort === "Poliert.");

// If the call fails, the answer must NOT be lost.
globalThis.__gesendet = [];
globalThis.__sollScheitern = true;

const trotzdem = await renderLukasVoice({
  systemPrompt: privaterVollkontext,
  conversation: verlaufMitWerkzeug,
  draft: "Die Seite zeigt drei Clips.",
});
pruefe("If there is a mistake, the draft goes out", trotzdem === "Die Seite zeigt drei Clips.");

// Without a draft, there is nothing to formulate — and no appeal.
globalThis.__gesendet = [];
globalThis.__sollScheitern = false;
const leer = await renderLukasVoice({
  systemPrompt: privaterVollkontext,
  conversation: verlaufMitWerkzeug,
  draft: "   ",
});
pruefe("without draft no response", leer === "");
pruefe("And not an unneeded appeal.", globalThis.__gesendet.length === 0);

if (fehler > 0) process.exit(1);
console.log("OK — output layer: no tool elements and no private full context in the second call; response is never lost.");
