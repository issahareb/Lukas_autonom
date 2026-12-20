// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

if (!process.argv[2]) {
  await withPostgres(async (_db, url) =>
    console.log(
      runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), "worker"])
        .trim()
        .split("\n")
        .at(-1),
    ),
  );
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  const config = {
    version: 1,
    server: "grocer",
    url: "https://shop.example.invalid/mcp",
    merchant: "store-17",
    account: "buyer-1",
    tool: "order",
    statusTool: "get_order_status",
  };
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_PURCHASE_ADAPTER: JSON.stringify(config),
  });
  const { pool } = await import("@workspace/db");
  const calls = [];
  let authoritative = false;
  let proof,
    rotate = false;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), config.url, "Only the synthetic, operator-pinned URL is allowed");
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer mock-fixture");
    if (init.method === "GET") return new Response(null, { status: 405 });
    const message = JSON.parse(String(init.body));
    const reply = (result) => Response.json({ jsonrpc: "2.0", id: message.id, result });
    if (message.method === "initialize")
      return reply({
        protocolVersion: message.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "shop", version: "1" },
      });
    if (message.method === "notifications/initialized") {
      if (rotate) await pool.query("UPDATE lukas_mcp_servers SET tokens=NULL");
      return new Response(null, { status: 202 });
    }
    assert.equal(message.method, "tools/call");
    const { name, arguments: args } = message.params;
    calls.push(name);
    if (name === "order") {
      proof = { ...args, status: "applied", reference: "PO-9", final: true, observedAt: Date.now() };
      if (authoritative) return reply({ content: [], structuredContent: proof });
      // Unstructured text cannot attest to an order. Only status lookup can confirm this purchase.
      return reply({ content: [{ type: "text", text: "success" }] });
    }
    assert.equal(name, "get_order_status");
    assert.equal(args.providerKey, proof.providerKey);
    return reply({ content: [], structuredContent: proof });
  };
  const { executeLukasTool: dispatch } = await import("../../src/lib/lukas-tools.ts");
  const { listeAktionen: list } = await import("../../src/lib/action-ledger.ts");
  const { checkOutcome } = await import("../../src/lib/order-resolution.ts");
  const { orderChannel } = await import("../../src/lib/mcp.ts");
  const order = { sku: "juice", quantity: 12, unit: "bottle", amountMinor: 1560, currency: "EUR", memo: "desk" };
  const { createReceiptBook } = await import("@workspace/lukas-core/agent/effect-receipt");
  const { checkFinalAnswer } = await import("../../src/lib/action-receipts.ts");
  const receiptBook = createReceiptBook({ task: "conversation:1", actor: "owner" });
  const request = () => dispatch("mcp__grocer__order", order, { conversationId: 1, receiptBook });
  try {
    await pool.query("INSERT INTO lukas_conversations(id,title) VALUES(1,'orders')");
    const tools = [{ name: "order" }, { name: "get_order_status" }];
    await pool.query(
      "INSERT INTO lukas_mcp_servers(slug,name,url,status,tools,selected_tools,tokens) VALUES('grocer','Grocer',$1,'connected',$2,$3,'{\"access_token\":\"mock-fixture\"}')",
      [config.url, JSON.stringify(tools), JSON.stringify(tools.map((t) => t.name))],
    );
    await request();
    assert.equal(calls.length, 0);
    await pool.query("UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE status='pending'");
    const result = await request();
    assert.deepEqual(calls, ["order"]);
    assert.equal(JSON.parse(result).status, "uncertain");
    assert.equal(proof.merchant, config.merchant);
    const [pending] = await list("unklar");
    assert.ok(pending.canCheckOrder);
    await pool.query("UPDATE lukas_mcp_servers SET enabled=false");
    assert.equal((await checkOutcome(pending.id, orderChannel)).status, "pending");
    assert.deepEqual(calls, ["order"]);
    await pool.query("UPDATE lukas_mcp_servers SET enabled=true");
    rotate = true;
    assert.equal((await checkOutcome(pending.id, orderChannel)).status, "pending");
    assert.deepEqual(calls, ["order"], "A revoked token prevents lookup even after connection");
    rotate = false;
    await pool.query('UPDATE lukas_mcp_servers SET tokens=\'{"access_token":"mock-fixture"}\'');
    assert.equal((await checkOutcome(pending.id, orderChannel)).status, "applied");
    assert.deepEqual(calls, ["order", "get_order_status"]);
    assert.equal((await list("unklar")).length, 0);
    assert.equal((await list("erfolgreich")).length, 1);
    assert.equal(
      receiptBook.current().length,
      0,
      "Lookup in a separate request cannot retroactively credit this turn",
    );
    authoritative = true;
    await request();
    await pool.query("UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE status='pending'");
    const confirmed = await request();
    assert.equal(JSON.parse(confirmed).status, "applied");
    assert.equal(receiptBook.current().length, 1);
    const summary = checkFinalAnswer("I ordered 12 bottles.", [], "", receiptBook);
    assert.ok(summary.includes("PO-9") && summary.includes("15.60 EUR") && summary.includes("juice"));
    console.log(
      "PASS real dispatcher and MCP client, intercepted transport, untrusted text, disabled connection, bound read-only result",
    );
  } finally {
    await pool.end();
  }
}
