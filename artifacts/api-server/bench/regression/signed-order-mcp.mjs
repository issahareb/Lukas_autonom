// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
    const { generateKeyPairSync } = await import("node:crypto");
    const { CompactSign } = await import("jose");
    const { stabil: stable } = await import("@workspace/lukas-core/agent/action-ledger");
    const { verifyStoredOrder } = await import("../../src/lib/signed-order.ts");
    const seller = generateKeyPairSync("ed25519");
    const receiptKey = {
      kid: "merchant-1",
      audience: "fixture",
      x: seller.publicKey.export({ format: "jwk" }).x,
    };
    const config = {
      version: 2,
      server: "grocer",
      url: "https://shop.example.invalid/mcp",
      merchant: "store-17",
      account: "buyer-1",
      tool: "order",
      statusTool: "get_order_status",
      receiptKey,
    };
    const setup = () => {
      process.env.LUKAS_PURCHASE_ADAPTER = JSON.stringify(config);
    };
    setup();
    const calls = [],
      statements = [],
      factsByAttempt = new Map();
    const sellerErrors = [];
    let mode = "unsigned";
    globalThis.fetch = async (target, init) => {
      try {
        assert.equal(String(target), config.url);
        assert.equal(init.redirect, "error");
        assert.equal(new Headers(init.headers).get("authorization"), "Bearer mock-fixture");
        if (init.method === "GET") return new Response(null, { status: 405 });
        const envelope = JSON.parse(String(init.body));
        const reply = (result) => Response.json({ jsonrpc: "2.0", id: envelope.id, result });
        if (envelope.method === "initialize")
          return reply({
            protocolVersion: envelope.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "shop", version: "1" },
          });
        if (envelope.method === "notifications/initialized") return new Response(null, { status: 202 });
        assert.equal(envelope.method, "tools/call");
        const { name, arguments: args } = envelope.params;
        const { receiptChallenge: challenge, memo, ...facts } = args;
        calls.push({ name, challenge, attemptId: facts.attemptId, providerKey: facts.providerKey });
        if (name === "order") {
          assert.equal(memo, "desk");
          assert.ok(!factsByAttempt.has(facts.attemptId));
          factsByAttempt.set(facts.attemptId, facts);
        } else {
          assert.equal(name, "get_order_status");
          assert.equal(memo, undefined);
          assert.deepEqual(factsByAttempt.get(facts.attemptId), facts);
        }
        const status = mode.includes("absent") ? "absent" : "applied";
        const result = {
          ...facts,
          status,
          final: true,
          observedAt: Date.now(),
          ...(status === "applied" ? { reference: "PO-" + facts.sku } : {}),
        };
        const respond = (structuredContent) => reply({ content: [], structuredContent });
        if (mode.startsWith("unsigned")) return respond(result);
        assert.equal(challenge.operation, name);
        assert.equal(challenge.audience, receiptKey.audience);
        if (mode === "replay") return respond(statements.at(-1));
        const signedReceipt = await new CompactSign(Buffer.from(stable({ challenge, result })))
          .setProtectedHeader({ alg: "Ed25519", kid: receiptKey.kid, typ: "lukas-order+jws" })
          .sign(seller.privateKey);
        const signed = { signedReceipt };
        statements.push(signed);
        if (mode === "rotate")
          process.env.LUKAS_PURCHASE_ADAPTER = JSON.stringify({
            ...config,
            receiptKey: { ...receiptKey, audience: "other" },
          });
        return respond(signed);
      } catch (err) {
        sellerErrors.push(String(err.message));
        throw err;
      }
    };
    const { executeLukasTool: dispatch } = await import("../../src/lib/lukas-tools.ts");
    const { listeAktionen: list, markiereVerwaisteAktionen: drain } =
      await import("../../src/lib/action-ledger.ts");
    const { checkOutcome } = await import("../../src/lib/order-resolution.ts");
    const { orderChannel } = await import("../../src/lib/mcp.ts");
    const { createReceiptBook } = await import("@workspace/lukas-core/agent/effect-receipt");
    await q("INSERT INTO lukas_conversations(id,title) SELECT n,'fixture' FROM generate_series(1,8)n");
    const tools = [{ name: "order" }, { name: "get_order_status" }];
    await q(
      `INSERT INTO lukas_mcp_servers(slug,name,url,status,tools,selected_tools,tokens)
      VALUES('grocer','Grocer',$1,'connected',$2,$3,'{"access_token":"mock-fixture"}')`,
      [config.url, JSON.stringify(tools), JSON.stringify(tools.map((t) => t.name))],
    );
    async function send(id, output) {
      mode = output;
      const order = {
        sku: "juice" + id,
        quantity: 12,
        unit: "bottle",
        amountMinor: 1560,
        currency: "EUR",
        memo: "desk",
      };
      const receiptBook = createReceiptBook({ task: "conversation:" + id, actor: "owner" });
      const request = () => dispatch("mcp__grocer__order", order, { conversationId: id, receiptBook });
      const before = calls.length;
      await request();
      assert.equal(calls.length, before, "A signature cannot replace the R3 decision");
      const approval = await q(
        "UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE conversation_id=$1 AND status='pending' RETURNING arguments_preview",
        [id],
      );
      assert.equal(approval.rowCount, 1);
      assert.deepEqual(JSON.parse(approval.rows[0].arguments_preview).provider, config);
      const message = await request();
      assert.equal(calls.length, before + 1);
      assert.deepEqual(sellerErrors, []);
      const data = JSON.parse(message);
      assert.doesNotMatch(message, /nonce|signedReceipt|receiptChallenge|receiptKey|Bearer/);
      const saved = (
        await q("SELECT id,status FROM lukas_aktionen WHERE unterhaltung=$1 ORDER BY id DESC LIMIT 1", [id])
      ).rows[0];
      assert.equal(receiptBook.current().length, data.status === "applied" ? 1 : 0);
      return { id: saved.id, action: saved.status, status: data.status, receiptBook };
    }
    const row = async (id) =>
      (
        await q(
          "SELECT id,ordinal,outcome,proof_ref,signed_receipt FROM lukas_action_attempts WHERE action_id=$1",
          [id],
        )
      ).rows[0];
    const lookup = async (id, output) => {
      mode = output;
      const verdict = await checkOutcome(id, orderChannel);
      assert.deepEqual(sellerErrors, []);
      return verdict.status;
    };
    const untrusted = await send(1, "unsigned");
    assert.equal(untrusted.status, "uncertain", "Unsigned response under a signed contract was accepted");
    assert.equal(untrusted.action, "unklar");
    assert.equal((await row(untrusted.id)).signed_receipt, null);
    assert.equal(await lookup(untrusted.id, "unsigned-absent"), "pending");
    assert.equal(await lookup(untrusted.id, "signed"), "applied");
    assert.equal(untrusted.receiptBook.current().length, 0, "Later lookup never credits the original answer");
    assert.equal(await lookup(untrusted.id, "signed"), "unavailable");
    const accepted = await send(2, "signed");
    assert.equal(accepted.status, "applied");
    for (const entry of [accepted, untrusted]) {
      const stored = await row(entry.id);
      const facts = factsByAttempt.get(stored.id);
      assert.equal(stored.outcome, "applied");
      assert.deepEqual(await verifyStoredOrder(config, facts, stored.signed_receipt), {
        status: "applied",
        reference: stored.proof_ref,
      });
      assert.equal(
        stored.signed_receipt.challenge.operation,
        entry === accepted ? "order" : "get_order_status",
      );
    }
    assert.doesNotMatch(JSON.stringify(await list("erfolgreich")), /signedReceipt|receiptChallenge/);
    const missing = await send(3, "signed-absent");
    assert.equal(missing.status, "uncertain");
    assert.equal(await lookup(missing.id, "replay"), "pending");
    assert.equal(await lookup(missing.id, "signed-absent"), "absent");
    const absentRow = await row(missing.id);
    assert.equal(
      (await verifyStoredOrder(config, factsByAttempt.get(absentRow.id), absentRow.signed_receipt)).status,
      "absent",
    );
    const replacement = await send(3, "signed");
    const next = await row(replacement.id);
    assert.equal(next.ordinal, 2);
    assert.equal(factsByAttempt.get(next.id).providerKey, factsByAttempt.get(absentRow.id).providerKey);
    assert.notEqual(next.id, absentRow.id);
    const rotated = await send(4, "rotate");
    setup();
    assert.equal(rotated.status, "uncertain");
    assert.equal((await row(rotated.id)).signed_receipt, null);
    assert.equal(await lookup(rotated.id, "signed"), "applied");
    await q(`CREATE FUNCTION interrupt_store() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.signed_receipt IS NOT NULL THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$`);
    await q(
      "CREATE TRIGGER stop_evidence BEFORE UPDATE ON lukas_action_attempts FOR EACH ROW EXECUTE FUNCTION interrupt_store()",
    );
    const failed = await send(5, "signed");
    const failedRow = await row(failed.id);
    assert.equal(failed.status, "uncertain");
    assert.equal(failedRow.signed_receipt, null);
    assert.equal(failedRow.proof_ref, null);
    assert.equal(failedRow.outcome, "pending");
    await q("DROP TRIGGER stop_evidence ON lukas_action_attempts");
    assert.equal(await lookup(failed.id, "signed"), "applied");
    await q("UPDATE lukas_aktionen SET status='reserviert',ergebnis='',prozess='v2:departed' WHERE id=$1", [
      accepted.id,
    ]);
    await drain();
    await drain();
    const recovered = (await q("SELECT status,ergebnis FROM lukas_aktionen WHERE id=$1", [accepted.id]))
      .rows[0];
    assert.equal(recovered.status, "erfolgreich");
    assert.equal(JSON.parse(recovered.ergebnis).reference, "PO-juice2");
    assert.equal(new Set(calls.map((c) => c.challenge.nonce)).size, calls.length);
    assert.equal(calls.filter((c) => c.name === "order").length, 6);
    await check("an incomplete evidence migration stops before handing off any new order", async () => {
      await q("ALTER TABLE lukas_action_attempts RENAME COLUMN signed_receipt TO unavailable");
      try {
        const before = calls.length;
        const id = 6;
        const item = {
          sku: "missing-column",
          quantity: 1,
          unit: "each",
          amountMinor: 400,
          currency: "EUR",
          memo: "desk",
        };
        const request = () => dispatch("mcp__grocer__order", item, { conversationId: id });
        await request();
        const approved = await q(
          "UPDATE lukas_approvals SET status='allowed',decided_at=now() WHERE conversation_id=$1 AND status='pending'",
          [id],
        );
        assert.equal(approved.rowCount, 1);
        await request().catch(() => {});
        assert.equal(calls.length, before);
      } finally {
        await q("ALTER TABLE lukas_action_attempts RENAME COLUMN unavailable TO signed_receipt");
      }
    });
    await check(
      "R3 and signed MCP dispatch, unsigned holds, rotation, read-only recovery, atomic evidence and no blind retry",
      async () => {
        assert.deepEqual(sellerErrors, []);
      },
    );
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "bound order attestations");
}
