// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {fixtureReview,withReview} from "./reviewed-connector.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), "worker"]);
    const summary = report.split("\n").filter((line) => line.startsWith("PASS"));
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
    const config = {
      version: 1,
      server: "grocer",
      url: "https://shop.example.invalid/mcp",
      merchant: "store-17",
      account: "buyer-1",
      tool: "order",
      statusTool: "get_order_status",
    };
    process.env.LUKAS_PURCHASE_ADAPTER = JSON.stringify(config);
    const { checkPolicy: policyGate } = await import("../../src/lib/policy.ts");
    const connectorFixture = fixtureReview("grocer", "order");
    const checkPolicy = withReview(policyGate, connectorFixture);
    const { mitAktionsbuch: dispatch, markiereVerwaisteAktionen: drain } =
      await import("../../src/lib/action-ledger.ts");
    const { submitOrder } = await import("../../src/lib/order-resolution.ts");
    let effects = 0;
    for (const [id, tool] of [
      [11, "mcp_call"],
      [12, "mcp__grocer__order"],
    ]) {
      await check("durable V1 receipt after interruption through " + tool, async () => {
        await q("INSERT INTO lukas_conversations(id,title) VALUES($1,'example')", [id]);
        const order = { sku: "juice" + id, quantity: 12, unit: "bottle", amountMinor: 1560, currency: "EUR" };
        const input = tool === "mcp_call" ? { server: "grocer", tool: "order", args: order } : order;
        const request = () => checkPolicy(tool, input, id);
        const initial = await request();
        assert.ok(initial.approvalId);
        await q("UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE id=$1", [
          initial.approvalId,
        ]);
        const approved = await request();
        assert.ok(approved.allow && approved.authorization);
        let action;
        const result = await dispatch(
          tool,
          input,
          id,
          async (ref) => {
            action = ref.actionId;
            return submitOrder(ref, async (c, t, args) => {
              effects++;
              return {
                ...args,
                status: "applied",
                reference: "PO-" + id,
                final: true,
                observedAt: Date.now(),
              };
            });
          },
          undefined,
          approved.authorization,
        );
        assert.equal(JSON.parse(result).status, "applied");
        // Recreate the durable state after proof storage but before local completion.
        await q(
          "UPDATE lukas_aktionen SET status='reserviert',ergebnis='',prozess='v2:departed' WHERE id=$1",
          [action],
        );
        await drain();
        await drain();
        const row = (await q("SELECT status,ergebnis FROM lukas_aktionen WHERE id=$1", [action])).rows[0];
        assert.equal(row.status, "erfolgreich");
        assert.equal(JSON.parse(row.ergebnis).reference, "PO-" + id);
      });
    }
    assert.equal(effects, 2);
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "receipt restart");
}
