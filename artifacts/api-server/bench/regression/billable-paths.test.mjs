// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import ts from "typescript";

// Detect accidental new direct SDK calls, moved checks and missing awaits.
// This inventory complements the live intercepted fixture. It does not prove
// absence of dynamically constructed endpoints or unrelated paid services.
function inventory(path, code) {
  const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  const routes = [];
  function walk(node) {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(file),
        endpoint = node.arguments[0]?.getText(file) ?? "";
      const provider = name.endsWith(".audio.transcriptions.create")
        ? "openai-transcription"
        : /\.(chat\.completions|responses|images|embeddings|audio\.speech)\.(create|generate)$/.test(
              name,
            )
          ? "openai"
          : name === "apiRequest" &&
              /\/live\/sessions/.test(node.arguments[1]?.getText(file)) &&
              !/\/(?:hangup|reject)/.test(node.arguments[1]?.getText(file))
            ? "openai-live"
            : name !== "fetch"
              ? undefined
              : endpoint.includes("ELEVENLABS_BASE")
                ? endpoint.includes("text-to-speech")
                  ? "elevenlabs-tts"
                  : "elevenlabs-session"
                : endpoint.includes("HIGGSFIELD_BASE") &&
                    !endpoint.includes("/requests/")
                  ? "higgsfield"
                  : endpoint.includes("api.voyageai.com/v1/embeddings")
                    ? "voyage"
                    : undefined;
      if (provider) {
        const statement = ts.findAncestor(node, ts.isStatement);
        const block = statement?.parent;
        const previous =
          block?.statements?.[block.statements.indexOf(statement) - 1]
            ?.expression;
        const attempt =
          previous && ts.isAwaitExpression(previous)
            ? previous.expression
            : null;
        assert.ok(
          attempt &&
            ts.isCallExpression(attempt) &&
            attempt.expression.getText(file) === "reserveDirectAttempt" &&
            attempt.arguments[0].text === provider,
          path + " requires an awaited direct reservation for " + provider,
        );
        routes.push(provider);
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(file);
  return routes;
}
test("every inventoried direct generation has an awaited reservation on its own path", () => {
  const root = fileURLToPath(new URL("../../src", import.meta.url));
  const observed = [];
  for (const name of readdirSync(root, { recursive: true }).sort()) {
    if (!name.endsWith(".ts")) continue;
    const path = join(root, name);
    const source = readFileSync(path, "utf8");
    if (
      !/\.create\b|\.generate\b|ELEVENLABS_BASE|HIGGSFIELD_BASE|apiRequest|api\.voyageai\.com/.test(
        source,
      )
    )
      continue;
    for (const route of inventory(relative(root, path), source))
      observed.push(route);
  }
  assert.deepEqual(
    observed.sort(),
    [
      "voyage",
      "openai-live",
      "openai-live",
      "openai",
      "openai",
      "openai",
      "openai",
      "openai-transcription",
      "elevenlabs-tts",
      "elevenlabs-session",
      "higgsfield",
    ].sort(),
  );
});
test("a missing, unawaited, sibling or differently priced guard fails the inventory", () => {
  const call = "await sdk.responses.create({})";
  for (const setup of [
    "",
    "reserveDirectAttempt('openai');",
    "if(paid)await reserveDirectAttempt('openai');",
    "await reserveDirectAttempt('voyage');",
  ])
    assert.throws(
      () => inventory("probe.ts", "async function run(){" + setup + call + "}"),
      /awaited direct reservation/,
    );
});
