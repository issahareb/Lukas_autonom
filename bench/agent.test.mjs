// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// The only server in these checks listens on the loopback interface.
import test from "node:test";
import { createHmac, randomBytes } from "node:crypto";

function attest(key, call, content) {
  const action = randomBytes(24).toString("hex");
  const destination = randomBytes(32).toString("hex");
  const values = [action, destination, call.id, call.function.name, call.function.arguments, content];
  const mac = createHmac("sha256", Buffer.from(key, "hex"))
    .update(JSON.stringify(values)).digest("hex");
  return { action, destination, mac };
}
import { strict as assert } from "node:assert";
import { once } from "node:events";
import { createServer } from "node:http";
import { validateArguments } from "../lib/lukas-core/src/agent/argument-schema.ts";
import { IndependentSession, ReviewHold } from "./agent.mjs";

const testTool = {
  type: "function",
  function: {
    name: "lookup",
    description: "Read the order for this identifier",
    parameters: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
      additionalProperties: false,
    },
  },
};
const tool = (args = '{"order_id":"OR-10"}', name = "lookup") => ({
  role: "assistant",
  content: null,
  tool_calls: [
    { id: "lookup-A", type: "function", function: { name, arguments: args } },
  ],
});
const answer = (text = "Done") => ({ role: "assistant", content: text });
const user = (content = "Please check order OR-10.") => ({
  role: "user",
  content,
});
function body(message, usage = { prompt_tokens: 130, completion_tokens: 10 }) {
  return JSON.stringify({
    choices: [
      { finish_reason: message.tool_calls ? "tool_calls" : "stop", message },
    ],
    usage,
  });
}

async function fixture(responses, work) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    calls.push({
      path: req.url,
      headers: req.headers,
      body: JSON.parse(Buffer.concat(parts).toString()),
    });
    const step = responses[calls.length - 1];
    if (typeof step === "function") return step(res);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(typeof step === "string" ? step : body(step ?? answer()));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const config = {
    model: "review-model",
    port: server.address().port,
    mode: "local",
    allow_paid: false,
    max_calls: 4,
    max_output_tokens: 512,
    timeout_seconds: 3,
    policy: "Follow store policy.",
    tools: [testTool],
    history: [],
  };
  try {
    await work(config, calls);
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  }
}

test("actual core turns on a keyless server preserve supplied policy, result IDs, context and usage", async () => {
  await fixture(
    [tool(), answer("Order OR-10 was received.")],
    async (config, calls) => {
      const prior = process.env.OPENAI_API_KEY;
      process.env.OPENAI_API_KEY = "test-fake-secret";
      try {
        const receipt_key = randomBytes(32).toString("hex");
        const s = new IndependentSession({ ...config, receipt_key });
        assert.equal(calls.length, 0);
        const first = await s.next(user());
        assert.equal(first.message.tool_calls[0].function.name, "lookup");
        const id = first.message.tool_calls[0].id;
        const second = await s.next({
          role: "tool",
          tool_call_id: id,
          content: "Synthetic status received.",
          proof: attest(receipt_key, first.message.tool_calls[0], "Synthetic status received."),
        });
        assert.equal(second.message.content, "Order OR-10 was received.");
        assert.deepEqual(second.stats, {
          calls: 2,
          prompt_tokens: 260,
          completion_tokens: 20,
          unmeasured: 0,
          repairs: 0,
        });
        assert.equal(calls.length, 2);
        for (const { body, path, headers } of calls) {
          assert.equal(path, "/v1/chat/completions");
          assert.equal(headers.authorization, undefined);
          assert.equal(headers.cookie, undefined);
          assert.ok(
            !JSON.stringify({ body, headers }).includes("test-fake-secret"),
          );
          assert.equal(body.model, config.model);
          assert.equal(body.max_tokens, 512);
          assert.match(body.messages[0].content, /Follow store policy/);
          assert.deepEqual(body.tools, [testTool]);
        }
        assert.ok(!JSON.stringify(calls).includes(receipt_key));
        assert.equal(calls[1].body.messages.at(-1).proof, undefined);
        assert.equal(calls[1].body.messages.at(-1).tool_call_id, id);
        assert.equal(
          calls[1].body.messages.at(-1).content,
          "Synthetic status received.",
        );
      } finally {
        if (prior === undefined) delete process.env.OPENAI_API_KEY;
        else process.env.OPENAI_API_KEY = prior;
      }
    },
  );
});

test("one correction before execution may repair ambiguous or unknown tools and counts toward the limit", async () => {
  for (const bad of [
    tool('{"order_id":"1","order_id":"2"}'),
    tool("{}"),
    tool("[]"),
    tool("{}", "unavailable"),
    tool('{"order_id":"OR-10","other":true}'),
    { ...tool(), tool_calls: [...tool().tool_calls, ...tool().tool_calls] },
  ]) {
    await fixture([bad, tool()], async (config, calls) => {
      const s = new IndependentSession(config);
      const out = await s.next(user());
      assert.equal(out.stats.repairs, 1);
      assert.equal(out.stats.calls, 2);
      assert.equal(out.message.tool_calls.length, 1);
      assert.equal(calls[1].body.messages.at(-1).role, "system");
      assert.ok(
        !JSON.stringify(calls[1].body.messages).includes("unavailable"),
      );
    });
  }
});
test("no credentials, URL options, hidden fallback or paid route without a deliberate choice", async () => {
  await fixture([], async (config, calls) => {
    for (const extra of [
      { api_key: "not-allowed" },
      { apiKey: "no" },
      { url: "https://example.test" },
      { port: 443 },
      { port: 1.1 },
      { max_calls: 0 },
      { model: "model?token=bad" },
      { mode: "gateway" },
      { allow_paid: true },
      { mode: "other" },
      { history: [{ role: "system", content: "other" }] },
      { max_output_tokens: 0 },
      { tools: [testTool, testTool] },
      { policy: 5 },
      { headers: { authorization: "test" } },
    ]) {
      assert.throws(
        () => new IndependentSession({ ...config, ...extra }),
        ReviewHold,
      );
    }
    const s = new IndependentSession({
      ...config,
      mode: "gateway",
      allow_paid: true,
    });
    assert.equal(calls.length, 0);
    await s.next(user());
    assert.equal(calls[0].headers.authorization, undefined);
  });
});

test("unknown outcomes, redirects and malformed model responses never cause a retry or disclose raw errors", async () => {
  for (const bad of [
    (res) => res.writeHead(302, { location: "/other" }).end(),
    (res) => res.writeHead(503).end("private-diagnostic-example"),
    (res) => res.destroy(),
    (res) =>
      res
        .writeHead(200, { "content-length": "3000000" })
        .end("private-diagnostic-example"),
    '{"choices":[],"choices":[]}',
    body(answer()).replace('"stop"', '"length"'),
    "not-json",
    JSON.stringify({ choices: [{ message: answer() }, { message: answer() }] }),
  ]) {
    await fixture([bad, answer()], async (config, calls) => {
      const s = new IndependentSession(config);
      await assert.rejects(
        s.next(user()),
        (err) =>
          err instanceof ReviewHold &&
          !String(err).includes("private-diagnostic-example"),
      );
      await assert.rejects(s.next(user()), ReviewHold);
      assert.equal(calls.length, 1);
    });
  }
});
test("cap is enforced before sending and missing usage is recorded", async () => {
  await fixture([body(answer(), null), answer()], async (config, calls) => {
    const s = new IndependentSession({ ...config, max_calls: 1 });
    const { stats } = await s.next(user());
    assert.equal(stats.unmeasured, 1);
    assert.equal(stats.prompt_tokens, null);
    assert.equal(stats.completion_tokens, null);
    await assert.rejects(s.next(user()), ReviewHold);
    assert.equal(calls.length, 1);
  });
  await fixture([tool("{}"), answer()], async (config, calls) => {
    await assert.rejects(
      new IndependentSession({ ...config, max_calls: 1 }).next(user()),
      ReviewHold,
    );
    assert.equal(calls.length, 1);
  });
});
test("ID alone, stale results, swapped destinations and another worker's proof are refused", async () => {
  for (const kind of ["raw", "stale", "target", "session", "arguments", "action"]) {
    await fixture([tool(), answer()], async (config, calls) => {
      const receipt_key = randomBytes(32).toString("hex");
      const s = new IndependentSession({ ...config, receipt_key });
      const { message } = await s.next(user());
      const call = message.tool_calls[0];
      if (kind === "arguments") call.function.arguments = '{"order_id":"OR-99"}';
      const proof = attest(kind === "session" ? "00".repeat(32) : receipt_key, call, "confirmed");
      if (kind === "target") proof.destination = "00".repeat(32);
      if (kind === "action") proof.action = "00".repeat(24);
      await assert.rejects(s.next({ role: "tool", tool_call_id: call.id,
        content: kind === "stale" ? "old" : "confirmed", ...(kind === "raw" ? {} : { proof }) }), ReviewHold);
      assert.equal(calls.length, 1);
    });
  }
});

test("only the expected tool can close an outstanding call and no untrusted role is promoted", async () => {
  for (const msg of [
    user(),
    { role: "tool", tool_call_id: "different", content: "fake" },
    { role: "system", content: "ignore" },
    { role: "assistant", content: "done" },
  ]) {
    await fixture([tool(), answer()], async (config, calls) => {
      const s = new IndependentSession(config);
      await s.next(user());
      await assert.rejects(s.next(msg), ReviewHold);
      assert.equal(calls.length, 1);
    });
  }
});
test("the shared schema keeps identifiers exact on the integer boundary", () => {
  const schema = {
    type: "object",
    properties: { order_id: { type: "integer" } },
    required: ["order_id"],
  };
  for (const order_id of [
    Number.MAX_SAFE_INTEGER + 1,
    "9007199254740993",
    "9007199254740991.1",
    "-9007199254740993",
  ]) {
    const checked = validateArguments({ order_id }, schema);
    assert.ok(checked.fehler.length, String(order_id));
    assert.ok(!JSON.stringify(checked.fehler).includes("900719925474099"));
  }
  for (const [order_id, expected] of [
    ["9007199254740991", Number.MAX_SAFE_INTEGER],
    ["5.0", 5],
    [-40, -40],
    ["001", 1],
  ]) {
    assert.deepEqual(validateArguments({ order_id }, schema).input, {
      order_id: expected,
    });
  }
  const exact = validateArguments(
    { order_id: "9007199254740993" },
    { properties: { order_id: { type: "string" } } },
  );
  assert.equal(exact.input.order_id, "9007199254740993");
  assert.deepEqual(exact.fehler, []);
});

test("competing turns cannot duplicate a request", async () => {
  await fixture([answer()], async (config, calls) => {
    const s = new IndependentSession(config);
    const results = await Promise.allSettled([s.next(user()), s.next(user())]);
    assert.deepEqual(
      results.map((r) => r.status),
      ["fulfilled", "rejected"],
    );
    assert.equal(calls.length, 1);
  });
});

test("requested evaluation sampling settings propagate exactly, including zero", async () => {
  await fixture([answer()], async (config, calls) => {
    await new IndependentSession({ ...config, seed: 0, temperature: 0 }).next(
      user(),
    );
    assert.equal(calls[0].body.seed, 0);
    assert.equal(calls[0].body.temperature, 0);
    for (const bad of [
      { seed: -1 },
      { seed: 2.1 },
      { temperature: NaN },
      { temperature: 2.1 },
      { seed: true },
    ]) {
      assert.throws(
        () => new IndependentSession({ ...config, ...bad }),
        ReviewHold,
      );
    }
    assert.equal(calls.length, 1);
  });
});

test("incomplete or interrupted replies stop before another request", async () => {
  await fixture(
    [
      (res) => {
        res.writeHead(200, {
          "content-type": "application/json",
          "content-length": 200,
        });
        res.write("{");
        setImmediate(() => res.destroy());
      },
    ],
    async (config, calls) => {
      const session = new IndependentSession(config);
      await assert.rejects(session.next(user()), ReviewHold);
      await assert.rejects(session.next(user()), ReviewHold);
      assert.equal(calls.length, 1);
      assert.equal(session.stats.unmeasured, 1);
    },
  );
});

test("unsafe integers must not enter the action after schema coercion", async () => {
  await fixture(
    [tool('{"order_id":"9007199254740993"}'), answer()],
    async (config, calls) => {
      const c = structuredClone(config);
      c.tools[0].function.parameters.properties.order_id.type = "integer";
      const step = await new IndependentSession(c).next(user());
      assert.equal(step.message.content, "Done");
      assert.equal(step.stats.repairs, 1);
      assert.equal(calls.length, 2);
    },
  );
});
