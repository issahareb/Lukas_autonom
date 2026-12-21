// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Optional signed order confirmations. Only the operator's contract selects a key.
// No JWT key discovery, signing material, provider calls or database access here.
import { createPublicKey, randomUUID } from "node:crypto";
import { compactVerify } from "jose";
import { stabil as stable } from "@workspace/lukas-core/agent/action-ledger";
import {
  checkOrder,
  contractHash,
  type OrderBinding,
  type OrderContract,
  type OrderVerdict,
} from "@workspace/lukas-core/agent/order-proof";

type Operation = OrderContract["tool" | "statusTool"];
type Challenge = Readonly<{
  audience: string;
  contractHash: string;
  operation: Operation;
  nonce: string;
  requestedAt: number;
}>;
export type StoredOrderProof = Readonly<{ challenge: Challenge; verifiedAt: number; signedReceipt: string }>;
type Review = { verdict: OrderVerdict; record?: StoredOrderProof };
const pending = (): Review => ({ verdict: { status: "pending" } });
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const exactKeys = (obj: Record<string, unknown>, keys: string[]) =>
  Object.keys(obj).length === keys.length && keys.every((k) => Object.hasOwn(obj, k));

export function prepareChallenge(
  contract: OrderContract,
  operation: Operation,
  now = Date.now(),
): Challenge | undefined {
  if (contract.version === 1) return undefined;
  if (!time(now) || (operation !== contract.tool && operation !== contract.statusTool))
    throw Error("Invalid order challenge");
  return Object.freeze({
    audience: contract.receiptKey.audience,
    contractHash: contractHash(contract)!,
    operation,
    nonce: randomUUID(),
    requestedAt: now,
  });
}

function validChallenge(contract: OrderContract, challenge: unknown, now: number): challenge is Challenge {
  return (
    contract.version === 2 &&
    isObject(challenge) &&
    exactKeys(challenge, ["audience", "operation", "contractHash", "nonce", "requestedAt"]) &&
    challenge.audience === contract.receiptKey.audience &&
    challenge.contractHash === contractHash(contract) &&
    (challenge.operation === contract.tool || challenge.operation === contract.statusTool) &&
    typeof challenge.nonce === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(challenge.nonce) &&
    time(now) &&
    time(challenge.requestedAt) &&
    now >= challenge.requestedAt &&
    now - challenge.requestedAt <= 60_000
  );
}

export async function reviewOrderReply(
  contract: OrderContract,
  facts: OrderBinding,
  challenge: Challenge | undefined,
  reply: unknown,
  now = Date.now(),
): Promise<Review> {
  if (contract.version === 1) return { verdict: checkOrder(facts, reply, now) };
  if (!validChallenge(contract, challenge, now) || !isObject(reply) || !exactKeys(reply, ["signedReceipt"]))
    return pending();
  const token = reply.signedReceipt;
  if (typeof token !== "string" || token.length > 8192) return pending();
  try {
    const parts = token.split(".");
    if (
      parts.length !== 3 ||
      parts.some((p) => !p || Buffer.from(p, "base64url").toString("base64url") !== p)
    )
      return pending();
    const { kid, x } = contract.receiptKey;
    // The JWS profile fixes the exact header and disallows embedded keys or key URLs.
    const expected = { alg: "Ed25519", kid, typ: "lukas-order+jws" };
    if (parts[0] !== Buffer.from(stable(expected)).toString("base64url")) return pending();
    const key = createPublicKey({ format: "jwk", key: { kty: "OKP", crv: "Ed25519", x } });
    const { payload } = await compactVerify(token, key, { algorithms: ["Ed25519"] });
    const bytes = Buffer.from(payload);
    const decoded: unknown = JSON.parse(bytes.toString("utf8"));
    if (
      !isObject(decoded) ||
      !exactKeys(decoded, ["challenge", "result"]) ||
      !bytes.equals(Buffer.from(stable(decoded))) ||
      stable(decoded.challenge) !== stable(challenge)
    )
      return pending();
    const result = decoded.result;
    if (!isObject(result) || !time(result.observedAt) || result.observedAt < challenge.requestedAt - 5_000)
      return pending();
    const fields = [...Object.keys(facts), "status", "final", "observedAt"];
    if (result.status === "applied") fields.push("reference");
    if (!exactKeys(result, fields)) return pending();
    const verdict = checkOrder(facts, result, now);
    if (verdict.status === "absent" && challenge.operation !== contract.statusTool) return pending();
    if (verdict.status !== "applied" && verdict.status !== "absent") return { verdict };
    return { verdict, record: Object.freeze({ challenge, verifiedAt: now, signedReceipt: token }) };
  } catch {
    // Includes invalid encodings, unknown keys and unverifiable claims.
    return pending();
  }
}

/** Historical review only. The recorded clock is local evidence, never authority
 * for a new dispatch, approval, lookup or retry. */
export async function verifyStoredOrder(contract: OrderContract, facts: OrderBinding, stored: unknown) {
  if (
    contract.version === 2 &&
    isObject(stored) &&
    exactKeys(stored, ["challenge", "verifiedAt", "signedReceipt"]) &&
    time(stored.verifiedAt) &&
    validChallenge(contract, stored.challenge, stored.verifiedAt)
  ) {
    const checked = await reviewOrderReply(
      contract,
      facts,
      stored.challenge,
      { signedReceipt: stored.signedReceipt },
      stored.verifiedAt,
    );
    if (checked.record) return checked.verdict;
  }
  throw Error("No matching signed seller statement");
}
