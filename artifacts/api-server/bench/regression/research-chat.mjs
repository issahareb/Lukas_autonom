// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, [
      "--import",
      "tsx",
      fileURLToPath(import.meta.url),
      "worker",
    ]);
    const summary = report
      .split("\n")
      .filter((line) => line.startsWith("PASS"));
    assert.ok(summary.length);
    console.log(summary.join("\n"));
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_BACKGROUND_PAUSED: "true",
  });
  const { pool } = await import("@workspace/db");
  const q = (query, args) => pool.query(query, args);
  const failures = [];
  const check = async (label, run) => {
    try {
      await run();
      console.log("PASS", label);
    } catch (err) {
      failures.push(label + ": " + String(err.message).slice(0, 128));
    }
  };
  try {
    const { once } = await import("node:events");
    const { default: express } = await import("express");
    const { readSourceCard } =
      await import("@workspace/lukas-core/agent/source-card");
    const app = express();
    app.use(express.json({ limit: "4mb" }));
    const api = app.listen(0, "127.0.0.1");
    await once(api, "listening");
    const base = "http://127.0.0.1:" + api.address().port;
    const token = "test-only";
    const original = globalThis.fetch;
    const local = "local:glm-5";
    Object.assign(process.env, {
      LUKAS_API_TOKEN: token,
      LUKAS_PUBLIC_URL: base,
      LUKAS_AUTONOMY_ENABLED: "false",
      LUKAS_CORE_MODEL: local,
      LUKAS_FAST_MODEL: local,
      LUKAS_LOCAL_BASE_URL: base + "/v1",
      LUKAS_FREE_LOCAL_ROUTE: JSON.stringify(["glm-5", base + "/v1"]),
      LUKAS_BROWSER_TOKEN: "browser-test",
      LUKAS_BROWSER_URL: base,
      LOG_LEVEL: "error",
      ...Object.fromEntries(
        [
          "FAST",
          "GENERAL",
          "REASONING",
          "VISION",
          "CODE",
          "LONG_CONTEXT",
          "VOICE",
        ].flatMap((key) =>
          ["LUKAS_MODEL_", "LUKAS_MODEL_FALLBACK_"].map((prefix) => [
            prefix + key,
            local,
          ]),
        ),
      ),
    });
    const first = "https://203.0.113.44/policy",
      second = "https://203.0.113.44/other";
    const listed = "https://listing.example/policy";
    const phrase = "The new fee is EUR 12 per month.";
    const answer = `“${phrase}” [first](${first})\n“${phrase}” [second](${second})\nSummary [listing](${listed})`;
    let attempts = [],
      reads = [],
      sites = 0,
      unexpected = 0,
      permitWeb = true,
      unoffered = false;
    globalThis.fetch = async (input, opts) => {
      const target = new URL(input?.url ?? input);
      if (target.origin === base) return original(input, opts);
      if (target.hostname.endsWith(".duckduckgo.com")) {
        sites++;
        return new Response(
          `<a class="result__a" href="${listed}">Example</a><a class="result__snippet">${phrase}</a>`,
        );
      }
      unexpected++;
      throw new Error("Offline fixture");
    };
    try {
      const { default: chat } = await import("../../src/routes/anthropic.ts");
      const { lukasAuth } = await import("../../src/middlewares/auth.ts");
      app.post("/render", (req, res) => {
        const { url } = req.body;
        if (
          ![first, second].includes(url) ||
          req.get("authorization") !== "Bearer browser-test"
        )
          return res.sendStatus(401);
        reads.push(url);
        res.json({
          ok: true,
          status: 200,
          url,
          text: url === first ? phrase : "The new fee is EUR 10 per month.",
        });
      });
      app.post("/v1/chat/completions", (req, res) => {
        const body = req.body;
        const names = (body.tools ?? []).map((t) => t.function.name).sort();
        const wants =
          permitWeb && names.length && !attempts.some((x) => x.names.length);
        attempts.push({
          names,
          system: body.messages[0]?.content,
          model: body.model,
        });
        const functions = unoffered
          ? [
              ["mcp_find_tool", { query: "web" }],
              ["query_memory", { query: "synthetic" }],
            ]
          : [
              ["web_search", { query: "monthly fee" }],
              ["browse_page", { url: first }],
              ["browse_page", { url: second }],
            ];
        const assistant = wants
          ? {
              role: "assistant",
              content: null,
              tool_calls: functions.map(([name, args], index) => ({
                ...(body.stream ? { index } : {}),
                id: "web" + index,
                type: "function",
                function: { name, arguments: JSON.stringify(args) },
              })),
            }
          : { role: "assistant", content: permitWeb ? answer : "hello" };
        const frame = {
          model: "glm-5",
          choices: [
            {
              index: 0,
              finish_reason: wants ? "tool_calls" : "stop",
              ...(body.stream ? { delta: assistant } : { message: assistant }),
            },
          ],
          usage: { prompt_tokens: 128, completion_tokens: 10 },
        };
        if (body.stream) {
          res.set("content-type", "text/event-stream");
          return res.end(
            "data: " + JSON.stringify(frame) + "\n\ndata: [DONE]\n\n",
          );
        }
        res.json(frame);
      });
      app.use(lukasAuth, chat);
      const send = async (content) => {
        attempts = [];
        const {
          rows: [{ id }],
        } = await q(
          "INSERT INTO lukas_conversations(title) VALUES('Local example') RETURNING id",
        );
        const response = await original(
          base + "/anthropic/conversations/" + id + "/messages",
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: "Bearer " + token,
            },
            body: JSON.stringify({ content }),
            signal: AbortSignal.timeout(24000),
          },
        );
        const text = await response.text();
        assert.equal(response.status, 200);
        assert.match(text, /"done":true/);
        const shown = await original(base + "/anthropic/conversations/" + id, {
          headers: { authorization: "Bearer " + token },
        });
        const messages = (await shown.json()).messages;
        assert.equal(messages.length, 2);
        return messages[1];
      };
      await check(
        "explicit research grounds quotes in two direct reads and keeps a listing separate after reload",
        async () => {
          const msg = await send(
            "/research Compare the public monthly fee across two policies.",
          );
          assert.ok(attempts.length > 0);
          const tools = attempts.filter((x) => x.names.length);
          assert.ok(tools.length, "No model turn with public research tools");
          for (const turn of tools) {
            assert.deepEqual(turn.names, [
              "browse_page",
              "fetch_url",
              "web_search",
            ]);
            assert.match(turn.system, /Public research mode/);
          }
          assert.equal(msg.content, answer);
          assert.equal(sites, 1);
          assert.deepEqual(reads.sort(), [first, second].sort());
          const report = readSourceCard(msg.steps);
          assert.ok(report, "Missing source comparison");
          assert.deepEqual(
            report.links.map((x) => [x.kind, x.quote]),
            [
              ["page", "found"],
              ["page", "missing"],
              ["listing", "none"],
            ],
          );
          assert.equal(report.repeatedHost, true);
          assert.equal(
            await q("SELECT id FROM lukas_approvals").then((x) => x.rowCount),
            0,
          );
        },
      );
      await check(
        "unoffered tools cannot expand the read set or inherit an earlier source",
        async () => {
          unoffered = true;
          const msg = await send("/recherche Öffentliche Preise vergleichen.");
          assert.ok(attempts.length >= 2);
          for (const turn of attempts.filter((x) => x.names.length)) {
            assert.deepEqual(turn.names, [
              "browse_page",
              "fetch_url",
              "web_search",
            ]);
          }
          assert.equal(msg.content, answer);
          for (const tool of ["mcp_find_tool", "query_memory"]) {
            const attempt = msg.steps.find((step) => step.tool === tool);
            assert.equal(attempt?.ok, false);
          }
          const report = readSourceCard(msg.steps);
          assert.ok(report);
          assert.deepEqual(
            report.links.map((x) => x.kind),
            ["unread", "unread", "unread"],
          );
          assert.equal(sites, 1);
          assert.equal(reads.length, 2);
          assert.equal(unexpected, 0);
          unoffered = false;
        },
      );
      await check(
        "an ordinary personal turn keeps its original tools and prompt and gets no source panel",
        async () => {
          permitWeb = false;
          const msg = await send("Hello");
          assert.equal(msg.content, "hello");
          assert.ok(
            attempts.every(
              (x) =>
                typeof x.system !== "string" ||
                !x.system.includes("Public research mode"),
            ),
          );
          assert.equal(readSourceCard(msg.steps ?? []), null);
          assert.equal(unexpected, 0);
        },
      );
    } finally {
      globalThis.fetch = original;
      api.closeAllConnections();
      await new Promise((r) => api.close(r));
    }
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Research chat");
}
