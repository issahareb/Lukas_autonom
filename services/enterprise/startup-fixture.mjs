// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Preloaded only in the isolated QA child. Never delegate a request to the network.
import assert from "node:assert/strict";

assert.equal(process.env.ENTERPRISE_QA_CHILD, "true");
assert.match(
  process.env.ENTERPRISE_QA_SCHEMA ?? "",
  /^qa_release_[0-9a-f]{20}$/,
);
assert.equal(process.env.AI_INTEGRATIONS_OPENAI_API_KEY, "fixture");
assert.equal(
  process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
  "http://127.0.0.1:1/v1",
);

function message(text) {
  return {
    type: "message",
    role: "assistant",
    content: [{ type: "output_text", text, annotations: [] }],
  };
}

function answer({ model, input, tools }) {
  const text = JSON.stringify(input);
  if (model === "gpt-6-luna") {
    const read = input.find((item) => item.type === "function_call_output");
    if (!read) {
      assert(tools.some((tool) => tool.name === "search_knowledge"));
      return {
        type: "function_call",
        name: "search_knowledge",
        call_id: "offline-read",
        arguments: JSON.stringify({ query: "polarlicht" }),
      };
    }
    const code = read.output.match(/Bestellnummer ist (\d{5})\./)?.[1];
    assert(code);
    return message(code);
  }
  if (model === "gpt-6.1-terra") {
    const code = text.match(/Texter: (\d{5})/)?.[1];
    assert(code);
    return message(code);
  }
  assert.equal(model, "gpt-6.2-sol");
  if (text.includes("laut Systemstatus")) {
    assert(
      input.some(
        (item) =>
          typeof item.content === "string" &&
          item.content.includes('"postgres":"Verbunden"'),
      ),
    );
    return message("PostgreSQL verbunden");
  }
  const { draft, evidence } = JSON.parse(
    input.findLast((m) => m.role === "user").content,
  );
  const proof = JSON.parse(evidence).find(
    (item) => item.tool === "search_knowledge",
  );
  const code = proof?.records?.[0]?.body?.match(
    /Bestellnummer ist (\d{5})\./,
  )?.[1];
  const pass = Boolean(code && draft === code + "\n" + code);
  return message(
    JSON.stringify({
      pass,
      reason: pass ? "ok" : "unsupported",
      routine: ["scope", "sources"],
    }),
  );
}

globalThis.fetch = async (input, init) => {
  assert.equal(String(input.url ?? input), "http://127.0.0.1:1/v1/responses");
  assert.equal(init.method, "POST");
  const payload = JSON.parse(init.body);
  return Response.json({
    id: "offline",
    object: "response",
    model: payload.model,
    status: "completed",
    output: [answer(payload)],
    usage: { input_tokens: 15, output_tokens: 8, total_tokens: 23 },
  });
};
