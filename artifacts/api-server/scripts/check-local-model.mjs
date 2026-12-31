// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that Lukas can actually use a local/self-hosted model — against a real HTTP server, not a
 * dummy. The server here speaks the OpenAI interface, just like Ollama, llama.cpp, vLLM or LM
 * Studio. When Lukas talks to THIS, he also talks to them. Two points on which such a connection
 * typically fails and which are therefore recorded here: - Tool calls. A model without tools is
 * useless for Lukas. - The backsliding case. If the local server is off, OpenAI must take over – a
 * shut down Ollama must not paralyze Lukas.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";

const dir = mkdtempSync(join(process.cwd(), ".lokal-check-"));
const out = join(dir, "client.mjs");

const mock = join(dir, "attrappe.mjs");
writeFileSync(
  mock,
  `globalThis.__openaiAufrufe ??= 0;
export const openai = {
  responses: {
    create: async () => {
      globalThis.__openaiAufrufe++;
      return { output: [], output_text: "von OpenAI", status: "completed" };
    },
  },
};
export const logger = { info() {}, warn() {}, error() {} };
`,
);

await build({
  entryPoints: ["src/lib/ai/model-client.ts"],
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

/** A server like Ollama provides. Remember what arrived. */
let lastEnquiry = null;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    lastEnquiry = { pfad: req.url, kopf: req.headers, inhalt: JSON.parse(body || "{}") };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: "Antwort vom lokalen Modell",
              tool_calls: [
                // Without "type" — some servers leave it out.
                { id: "call_a", function: { name: "web_search", arguments: '{"query":"test"}' } },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      }),
    );
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const { callLukasModel } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

process.env.LUKAS_LOCAL_BASE_URL = `http://127.0.0.1:${port}/v1`;

const result = await callLukasModel({
  route: { provider: "local", model: "kimi-k2", profile: "general", reason: "Test" },
  messages: [{ role: "user", content: "Hallo" }],
  tools: [
    {
      type: "function",
      function: { name: "web_search", description: "sucht", parameters: { type: "object", properties: {} } },
    },
  ],
});

check("The local server was asked, not OpenAI", globalThis.__openaiAufrufe === 0);
check("See also /v1/chat/completions", lastEnquiry?.pfad === "/v1/chat/completions");
check("the model is submitted", lastEnquiry?.inhalt.model === "kimi-k2");
check("The tools also", lastEnquiry?.inhalt.tools?.length === 1);
check("No authorization header without a key", !lastEnquiry?.kopf.authorization);
check("The answer arrives", result.content === "Antwort vom lokalen Modell");
check("and the tool call also", result.toolCalls[0]?.name === "web_search");
check("with his arguments", result.toolCalls[0]?.arguments.includes("test"));

// With a key, the header must be set.
process.env.LUKAS_LOCAL_API_KEY = "geheim";
await callLukasModel({
  route: { provider: "local", model: "kimi-k2", profile: "general", reason: "Test" },
  messages: [{ role: "user", content: "Hallo" }],
});
check("with a key he is sent", lastEnquiry?.kopf.authorization === "Bearer geheim");
delete process.env.LUKAS_LOCAL_API_KEY;

/*
 * The most important case is that the local server is gone. Lukas must not stop there - it will only
 * become more expensive again.
 */
await new Promise((r) => server.close(r));
globalThis.__openaiAufrufe = 0;

delete process.env.LUKAS_CROSS_PROVIDER;
let blocked = false;
try {
  await callLukasModel({route:{provider:"local",model:"kimi-k2",profile:"general",reason:"Test"},
    messages:[{role:"user",content:"Hallo"}]});
} catch { blocked = true; }
check("without permission, local data will remain local", blocked && globalThis.__openaiAufrufe === 0);
process.env.LUKAS_CROSS_PROVIDER="true";
const anyway = await callLukasModel({
  route: { provider: "local", model: "kimi-k2", profile: "general", reason: "Test" },
  messages: [{ role: "user", content: "Hallo" }],
});
check("Dead local servers openAI", globalThis.__openaiAufrufe === 1);
check("And there comes an answer", anyway.content === "von OpenAI");

if (errorValue > 0) process.exit(1);
console.log("OK — Local model: Call, tools and fall back on OpenAI correctly.");
