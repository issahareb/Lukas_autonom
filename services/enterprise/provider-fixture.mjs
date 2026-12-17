// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Loaded exclusively via --import in the disposable loopback regression process.
import assert from "node:assert/strict";
assert.equal(process.env.AI_INTEGRATIONS_OPENAI_API_KEY, "fixture");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "127.0.0.1");
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input.url || input);
  if (url.hostname === "127.0.0.1") return original(input, init);
  const headers = new Headers(init.headers);
  const provider = {
    "api.openai.com": "openai",
    "api.anthropic.com": "anthropic",
    "generativelanguage.googleapis.com": "google",
  }[url.hostname];
  assert.ok(provider);
  const key = "fixture-provider-" + provider;
  const list = url.pathname.endsWith("/models");
  assert.equal(init.redirect, "error");
  const token =
    provider === "google" && list
      ? headers.get("x-goog-api-key")
      : provider === "anthropic"
        ? headers.get("x-api-key")
        : headers.get("authorization")?.replace(/^Bearer /, "");
  assert.equal(token, key);
  const model = {
    openai: "gpt-7-test",
    anthropic: "claude-test",
    google: "gemini-test",
  }[provider];
  if (list)
    return Response.json(
      provider === "google"
        ? {
            models: [
              {
                name: "models/" + model,
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }
        : { data: [{ id: model }, { id: "other" }] },
    );
  const body = JSON.parse(init.body);
  assert.equal(body.model, model);
  assert.ok(!init.body.includes(key));
  const text = "provider-" + provider;
  const usage = { input_tokens: 15, output_tokens: 8 };
  if (provider === "google")
    return Response.json({
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: 15, completion_tokens: 8 },
    });
  if (provider === "anthropic")
    return Response.json({ content: [{ type: "text", text }], usage });
  return Response.json({
    model,
    id: "test",
    object: "response",
    status: "completed",
    output: [
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }],
      },
    ],
    usage,
  });
};
