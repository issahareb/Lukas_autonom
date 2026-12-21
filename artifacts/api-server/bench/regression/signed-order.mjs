// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// An isolated merchant fixture owns the signing key. Production only verifies.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, verify } from "node:crypto";
import { CompactSign } from "jose";
import { stabil as stable } from "@workspace/lukas-core/agent/action-ledger";
import { orderFacts, purchaseContract } from "@workspace/lukas-core/agent/order-proof";

const seller = generateKeyPairSync("ed25519");
const differentSeller = generateKeyPairSync("ed25519");
const key = { kid: "seller-1", audience: "installation-3", x: seller.publicKey.export({ format: "jwk" }).x };
const config = {
  version: 2,
  server: "grocer",
  url: "https://shop.example.invalid/mcp",
  merchant: "store-17",
  account: "buyer-1",
  tool: "order",
  statusTool: "get_order_status",
  receiptKey: key,
};
const contract = purchaseContract(JSON.stringify(config));
assert.deepEqual(contract, config);
assert.ok(Object.isFrozen(contract) && Object.isFrozen(contract.receiptKey));
for (const receiptKey of [
  undefined,
  null,
  {},
  { ...key, kid: "" },
  { ...key, audience: " " },
  { ...key, x: key.x + "=" },
  { ...key, x: key.x.slice(0, -1) },
  { ...key, d: "no-private-material" },
  { ...key, url: "https://example.invalid" },
]) {
  assert.throws(() => purchaseContract(JSON.stringify({ ...config, receiptKey })));
}
assert.throws(() => purchaseContract(JSON.stringify({ ...config, version: 1 })));
const { prepareChallenge, reviewOrderReply, verifyStoredOrder } =
  await import("../../src/lib/signed-order.ts");
const input = { sku: "juice", quantity: 12, unit: "bottle", amountMinor: 1560, currency: "EUR" };
const attempt = {
  intentId: "intent-1",
  attemptId: "attempt-1",
  providerKey: "key-1",
  payloadHash: "a".repeat(64),
};
const facts = orderFacts(contract, input, attempt);
const now = 1700000000000;
const challenge = prepareChallenge(contract, "order", now);
const lookup = prepareChallenge(contract, "get_order_status", now);
assert.ok(Object.isFrozen(challenge));
assert.equal(challenge.audience, key.audience);
assert.notEqual(challenge.nonce, lookup.nonce);
assert.notEqual(challenge.nonce, prepareChallenge(contract, "order", now).nonce);
const proof = { ...facts, status: "applied", reference: "PO-13", observedAt: now, final: true };
const absent = { ...facts, status: "absent", observedAt: now, final: true };
const header = { alg: "Ed25519", kid: key.kid, typ: "lukas-order+jws" };
const sign = async (result, ticket = challenge, pair = seller, attributes = header, encode = stable) => ({
  signedReceipt: await new CompactSign(Buffer.from(encode({ challenge: ticket, result })))
    .setProtectedHeader(attributes)
    .sign(pair.privateKey),
});
const review = (reply, ticket = challenge, binding = facts, at = now + 1500) =>
  reviewOrderReply(contract, binding, ticket, reply, at);
const good = await sign(proof);
const confirmed = await review(good);
assert.deepEqual(confirmed.verdict, { status: "applied", reference: "PO-13" });
assert.deepEqual(confirmed.record, { challenge, verifiedAt: now + 1500, signedReceipt: good.signedReceipt });
const [protectedHeader, body, signature] = good.signedReceipt.split(".");
assert.equal(
  verify(
    null,
    Buffer.from(protectedHeader + "." + body),
    seller.publicKey,
    Buffer.from(signature, "base64url"),
  ),
  true,
);
assert.equal((await verifyStoredOrder(contract, facts, confirmed.record)).status, "applied");
const negative = await review(await sign(absent, lookup), lookup);
assert.deepEqual(negative.verdict, { status: "absent" });
assert.equal((await verifyStoredOrder(contract, facts, negative.record)).status, "absent");
assert.equal((await review(await sign(absent))).verdict.status, "pending", "A write never proves absence");

let rejected = 0;
async function held(result) {
  const { verdict, record } = await result;
  assert.ok(["pending", "disputed"].includes(verdict.status));
  assert.equal(record, undefined);
  rejected++;
}
for (const reply of [
  undefined,
  null,
  proof,
  { ...good, ...proof },
  { signedReceipt: "." },
  { signedReceipt: good.signedReceipt + "=" },
  { signedReceipt: "x".repeat(20000) },
  { signedReceipt: protectedHeader + "." + body + "." + signature.slice(0, -8) },
  await sign(proof, challenge, differentSeller),
  await sign(proof, challenge, seller, { ...header, kid: "another" }),
  await sign(proof, challenge, seller, { ...header, typ: "JWT" }),
  await sign(proof, challenge, seller, { ...header, extra: "value" }),
  await sign(proof, challenge, seller, header, (v) => " " + stable(v)),
  await sign({ ...proof, extra: "data" }),
  await sign({ ...proof, final: false }),
  await sign({ ...proof, reference: "" }),
  await sign({ ...proof, status: "partial" }),
  await sign({ ...proof, observedAt: now - 5001 }),
  await sign({ ...proof, observedAt: now + 6501 }),
])
  await held(review(reply));
for (const [field, val] of Object.entries(facts)) {
  const different = typeof val === "string" ? val + "-changed" : val + 1;
  await held(review(await sign({ ...proof, [field]: different })));
}
for (const patch of [
  { nonce: randomUUID() },
  { audience: "another" },
  { requestedAt: now - 1 },
  { operation: "get_order_status" },
])
  await held(review(await sign(proof, { ...challenge, ...patch })));
await held(review(good, lookup));
await held(review(good, prepareChallenge(contract, "order", now)));
await held(review(good, challenge, facts, now + 60001));
await held(review(good, challenge, facts, now - 1));
await held(review(good, challenge, { ...facts, attemptId: "another" }));
for (const different of [
  { url: "https://another.example.invalid/mcp" },
  { server: "different" },
  { receiptKey: { ...key, audience: "another" } },
  { receiptKey: { ...key, kid: "another" } },
  { receiptKey: { ...key, x: differentSeller.publicKey.export({ format: "jwk" }).x } },
]) {
  const c = purchaseContract(JSON.stringify({ ...config, ...different }));
  await held(reviewOrderReply(c, facts, challenge, good, now));
  await assert.rejects(verifyStoredOrder(c, facts, confirmed.record));
}
await assert.rejects(verifyStoredOrder(contract, { ...facts, providerKey: "other" }, confirmed.record));
await assert.rejects(verifyStoredOrder(contract, facts, { ...confirmed.record, verifiedAt: now + 60001 }));
console.log("PASS signed seller statements, bound outcomes, independent verification and", rejected, "holds");

// The historical reviewer reads the expected contract and order from a
// separate trusted input. An archive cannot supply its own trusted key.
const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const { fileURLToPath } = await import("node:url");
const { spawnSync } = await import("node:child_process");
const dir = mkdtempSync(join(tmpdir(), "order-review-"));
const expected = {
  contract,
  binding: facts,
  operation: "order",
  status: "applied",
  reference: proof.reference,
};
try {
  const reviewFile = (expectation, document, status) => {
    const files = [join(dir, "trusted.json"), join(dir, "receipt.json")];
    [expectation, document].forEach((value, i) =>
      writeFileSync(files[i], typeof value === "string" ? value : JSON.stringify(value), { mode: 0o600 }),
    );
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        fileURLToPath(new URL("../../scripts/verify-order-receipt.mjs", import.meta.url)),
        ...files,
      ],
      {
        encoding: "utf8",
        timeout: 12000,
        env: { PATH: process.env.PATH, TMPDIR: dir, TSX_DISABLE_CACHE: "1" },
      },
    );
    assert.ifError(run.error);
    assert.equal(run.status, status);
    assert.ok(run.stdout.length, "Verifier must return a machine-readable verdict");
    assert.doesNotMatch(
      run.stdout + run.stderr,
      /PO-13|juice|key-1|receiptKey|private-fixture|shop\.example|signedReceipt/,
    );
    const answer = JSON.parse(run.stdout);
    assert.equal(answer.verified, status === 0);
    if (status === 0) assert.equal(answer.status, expectation.status);
  };
  reviewFile(expected, confirmed.record, 0);
  reviewFile(
    { contract, binding: facts, operation: "get_order_status", status: "absent" },
    negative.record,
    0,
  );
  reviewFile({ ...expected, reference: "PO-14" }, confirmed.record, 2);
  reviewFile({ ...expected, operation: "get_order_status" }, confirmed.record, 2);
  reviewFile({ ...expected, binding: { ...facts, account: "someone-else" } }, confirmed.record, 2);
  reviewFile(
    {
      ...expected,
      contract: {
        ...contract,
        receiptKey: { ...key, x: differentSeller.publicKey.export({ format: "jwk" }).x },
      },
    },
    confirmed.record,
    2,
  );
  reviewFile(
    expected,
    JSON.stringify(confirmed.record).replace("{", '{"signedReceipt":"private-fixture",'),
    2,
  );
  reviewFile(expected, "private-fixture", 2);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
assert.throws(() => purchaseContract(JSON.stringify(config).replace("{", '{"version":1,')));
assert.throws(() => purchaseContract(JSON.stringify(config).replace('"kid":', '"kid":"duplicate","kid":')));
console.log(
  "PASS two independent historical file checks, six unusable archives or expectations, strict contract parsing",
);
