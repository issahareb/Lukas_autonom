// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

if (!process.argv[2]) {
  await withPostgres(async (db, url) => {
    await db.query(
      await readFile(
        new URL("../../../../lib/lukas-core/spend.sql", import.meta.url),
        "utf8",
      ),
    );
    await db.query(
      "INSERT INTO lukas_spend_accounts(id,limit_microusd,expires_at,active) VALUES ('direct',100,now()+interval '1 hour',true)",
    );
    await db.query(
      "INSERT INTO lukas_spend_routes VALUES ('direct','openai','fixture',40,10),('direct','voyage','voyage-3.5-lite',128,30)",
    );
    console.log(
      runInFixture(url, [
        "--import",
        "tsx",
        fileURLToPath(import.meta.url),
        "worker",
      ])
        .trim()
        .split("\n")
        .at(-1),
    );
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    VOYAGE_API_KEY: "fixture",
  });
  const { pool } = await import("@workspace/db");
  const { embedNewRows } = await import("../../src/lib/memory-retrieval.ts");
  let sent = 0;
  const payloads = [];
  global.fetch = async (target, init) => {
    sent++;
    assert.equal(target, "https://api.voyageai.com/v1/embeddings");
    const texts = JSON.parse(init.body).input;
    payloads.push(texts);
    return Response.json({
      data: texts
        .map((text, index) => ({
          index,
          embedding: [text === "Synthetic note" ? 0.3 : 0.5, 0.2],
        }))
        .reverse(),
    });
  };
  try {
    await pool.query(
      "INSERT INTO lukas_memories(content,category,embedding) VALUES('Synthetic note','test',NULL)",
    );
    await pool.query(
      "INSERT INTO lukas_memories(content,category) VALUES('Database default','test')",
    );
    await pool.query(
      "INSERT INTO lukas_memories(content,gueltig_bis,embedding) VALUES('Obsolete',now(),NULL)",
    );
    await pool.query(
      "INSERT INTO lukas_claims(subject,predicate,value,status,embedding) VALUES('Expired','is','withdrawn','retracted',NULL)",
    );
    assert.equal(await embedNewRows(), 0);
    assert.equal(sent, 0, "Background embeddings require spending authority");
    const { reserveDirectAttempt } =
      await import("@workspace/lukas-core/usage/direct-spend");
    const { inSpendScope } =
      await import("@workspace/lukas-core/usage/spend-policy");
    const direct = () =>
      reserveDirectAttempt("openai", "fixture", 40, "portfolio");
    await direct();
    await assert.rejects(inSpendScope("autonomie", direct));
    process.env.LUKAS_REQUIRE_MODEL_BUDGET = "true";
    await assert.rejects(direct());
    const { callMcpTool } = await import("../../src/lib/mcp.ts");
    const tools = ["generate_image", "generate_video"].map((name) => ({
      name,
      inputSchema: {
        properties: { params: { type: "object" } },
        required: ["params"],
      },
    }));
    const media = (
      await pool.query(
        "INSERT INTO lukas_mcp_servers(slug,name,url,status,tools,selected_tools) VALUES('studio','Studio','https://studio.example.invalid/mcp','connected',$1,$2) RETURNING id",
        [JSON.stringify(tools), JSON.stringify(tools.map((t) => t.name))],
      )
    ).rows[0].id;
    const { SpendingDenied } =
      await import("@workspace/lukas-core/usage/spend-policy");
    for (const kind of tools)
      await assert.rejects(
        callMcpTool(media, kind.name, { model: "fixture" }),
        SpendingDenied,
      );
    assert.equal(
      sent,
      0,
      "Denied generation must stop before connecting to MCP",
    );
    process.env.LUKAS_SPEND_ACCOUNT = "direct";
    for (const payload of [
      {},
      { model: "fixture" },
      { params: { model: "fixture" } },
      { params: { model: "fixture" }, model: "x" },
    ])
      await assert.rejects(
        callMcpTool(media, "generate_image", payload),
        SpendingDenied,
      );
    assert.equal(sent, 0);
    process.env.LUKAS_ROUTE_POLICY = JSON.stringify({
      "*": ["openai:fixture"],
    });
    assert.equal(await embedNewRows(), 0);
    assert.equal(sent, 0, "No secondary data export outside the route policy");
    delete process.env.LUKAS_ROUTE_POLICY;
    assert.equal(await embedNewRows(), 2);
    assert.equal(sent, 1);
    assert.deepEqual(payloads[0].sort(), [
      "Database default",
      "Synthetic note",
    ]);
    assert.deepEqual(
      (
        await pool.query("SELECT embedding FROM lukas_memories ORDER BY id")
      ).rows.map((r) => r.embedding),
      [[0.3, 0.2], [0.5, 0.2], null],
    );
    for (const kind of [
      "openai-live",
      "openai-transcription",
      "elevenlabs-tts",
      "elevenlabs-session",
      "higgsfield",
    ])
      await assert.rejects(
        reserveDirectAttempt(kind, "fixture", 1, "portfolio"),
      );
    await assert.rejects(
      reserveDirectAttempt("openai", "fixture", 41, "portfolio"),
    );
    const result = await Promise.allSettled(Array.from({ length: 24 }, direct));
    assert.equal(result.filter((r) => r.status === "fulfilled").length, 7);
    assert.equal(
      (await pool.query("SELECT reserved_microusd FROM lukas_spend_accounts"))
        .rows[0].reserved_microusd,
      "100",
    );
    await pool.query(
      "INSERT INTO lukas_spend_routes VALUES ('direct','higgsfield','fixture',1,20)",
    );
    await pool.query("UPDATE lukas_spend_accounts SET limit_microusd=120");
    let attempts = 0;
    global.fetch = async () => {
      attempts++;
      throw new Error("Offline media transport failure");
    };
    await assert.rejects(
      callMcpTool(media, "generate_video", { params: { model: "fixture" } }),
      /Offline media transport failure/,
    );
    await assert.rejects(
      callMcpTool(media, "generate_video", { model: "fixture" }),
      SpendingDenied,
    );
    assert.equal(attempts, 1);
    assert.equal(
      (await pool.query("SELECT reserved_microusd FROM lukas_spend_accounts"))
        .rows[0].reserved_microusd,
      "120",
    );
    console.log(
      "PASS direct provider routes, background indexing, policy denial, telemetry-independent holds and concurrency",
    );
  } finally {
    await pool.end();
  }
}
