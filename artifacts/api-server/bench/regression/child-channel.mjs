// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) =>
    console.log(
      runInFixture(url, [
        "--import",
        "tsx",
        fileURLToPath(import.meta.url),
        "worker",
      ])
        .trim()
        .split("\n")
        .find((line) => line.startsWith("PASS")),
    ),
  );
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  const base = "http://127.0.0.1:39764/v1";
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_LOCAL_BASE_URL: base,
    LUKAS_FREE_LOCAL_ROUTE: JSON.stringify(["offline", base]),
    LUKAS_MODEL_GENERAL: "local:offline",
    LUKAS_MODEL_FAST: "local:offline",
    LUKAS_MODEL_REASONING: "local:offline",
    LUKAS_MODEL_CODE: "local:offline",
    LUKAS_BACKGROUND_PAUSED: "true",
    LUKAS_STRUCTURED_CHILD_RESULTS: "true",
  });
  let sent = 0,
    mode = "legacy";
  global.fetch = async (target, init) => {
    assert.equal(String(target), base + "/chat/completions");
    const body = JSON.parse(init.body);
    sent++;
    let content = "Legacy opinion";
    if (mode !== "legacy") {
      assert.equal(body.tools?.length ?? 0, 0);
      const { evidence } = JSON.parse(body.messages.at(-1).content);
      assert.doesNotMatch(init.body, /store-17|PO-7|buyer-1/);
      content = JSON.stringify({
        version: 1,
        nonce: evidence.nonce,
        facts: evidence.facts.filter((f) => f.field === "quantity"),
      });
      if (mode === "bad") content = content.replace("bottle", "crate");
    }
    return Response.json({
      model: body.model,
      choices: [
        { finish_reason: "stop", message: { role: "assistant", content } },
      ],
      usage: { prompt_tokens: 120, completion_tokens: 10 },
    });
  };
  const { pool } = await import("@workspace/db");
  const { executeLukasTool: dispatch } =
    await import("../../src/lib/lukas-tools.ts");
  const { createReceiptBook } =
    await import("@workspace/lukas-core/agent/effect-receipt");
  const receiptBook = createReceiptBook({
    task: "conversation:1:0",
    actor: "owner",
  });
  const tool = { agent: "analyst", auftrag: "Read the confirmed quantity" };
  const ask = { ...tool, resultSchema: "receipt_facts.v1" };
  const ctx = { receiptBook, conversationId: 1, ownerDashboard: true };
  try {
    await pool.query(
      "INSERT INTO lukas_conversations(id,title) VALUES(1,'orders')",
    );
    await assert.rejects(
      dispatch("ask_subagent", ask, ctx),
      /structured|parent/i,
      "No implicit downgrade of a structured request",
    );
    assert.equal(sent, 0);
    const { childResultSlot, latestInput } =
      await import("../../src/lib/child-results.ts");
    const {
      rows: [user],
    } = await pool.query(
      "INSERT INTO lukas_messages(conversation_id,role,content) VALUES (1,'user','Verify') RETURNING id",
    );
    const slot = () =>
      childResultSlot(receiptBook, () => latestInput(1, user.id, "Verify"));
    const params = {
      sku: "juice",
      quantity: 12,
      unit: "bottle",
      amountMinor: 1560,
      currency: "EUR",
    };
    const stage = receiptBook.begin("mcp__grocer__order", params);
    stage.record({
      ...params,
      kind: "order",
      status: "applied",
      destination: "store-17",
      reference: "PO-7",
      account: "buyer-1",
    });
    stage.commit();
    for (const bad of [
      { agent: "macher" },
      { resultSchema: "future" },
      { resultSchema: null },
    ])
      await assert.rejects(
        dispatch("ask_subagent", { ...ask, ...bad }, { ...ctx, child: slot() }),
      );
    delete process.env.LUKAS_STRUCTURED_CHILD_RESULTS;
    await assert.rejects(
      dispatch("ask_subagent", ask, { ...ctx, child: slot() }),
    );
    assert.equal(sent, 0);
    process.env.LUKAS_STRUCTURED_CHILD_RESULTS = "true";
    mode = "bad";
    await assert.rejects(
      dispatch("ask_subagent", ask, { ...ctx, child: slot() }),
    );
    mode = "ok";
    const child = slot();
    const marker = await dispatch("ask_subagent", ask, { ...ctx, child });
    const result = await child.publish(marker, async () => {});
    assert.equal(JSON.parse(result).facts[0].value, 12);
    assert.equal(sent, 2);
    const discovered = slot();
    const via = await dispatch(
      "mcp_call",
      { tool: "ask_subagent", args: ask },
      { ...ctx, child: discovered },
    );
    await pool.query(
      "INSERT INTO lukas_messages(conversation_id,role,content) VALUES(1,'user','Wait')",
    );
    await assert.rejects(
      discovered.publish(via, async () => assert.fail("new input")),
    );
    await assert.rejects(
      dispatch("ask_subagent", ask, { ...ctx, child: slot() }),
    );
    assert.equal(sent, 3, "Newer input prevents another attempt");
    mode = "legacy";
    assert.match(await dispatch("ask_subagent", tool, ctx), /Legacy opinion/);
    console.log(
      "PASS real dispatcher and tool alias, scoped typed helper, read-only model, wrong unit, user updates and text compatibility",
    );
  } finally {
    await pool.end();
  }
}
