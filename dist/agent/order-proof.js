// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { stable } from "./action-ledger.js";
import { parseStrictJson } from "./strict-json.js";
const id = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(v);
const object = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const amount = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export function purchaseContract(config) {
    if (!config?.trim())
        return null;
    let c;
    try {
        c = parseStrictJson(config);
    }
    catch {
        throw Error("Invalid purchase adapter configuration");
    }
    if (!object(c) ||
        (c.version !== 1 && c.version !== 2) ||
        Object.keys(c).length !== (c.version === 1 ? 7 : 8) ||
        c.tool !== "order" ||
        !id(c.server) ||
        c.server.includes("__") ||
        !id(c.merchant) ||
        !id(c.account) ||
        !id(c.statusTool) ||
        c.statusTool !== "get_order_status" ||
        typeof c.url !== "string")
        throw Error("Invalid purchase adapter binding");
    let url;
    try {
        url = new URL(c.url);
    }
    catch {
        throw Error("Invalid purchase adapter URL");
    }
    if (url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.href !== c.url)
        throw Error("Purchase adapter requires a canonical HTTPS endpoint without credentials");
    const adapter = {
        server: c.server,
        url: c.url,
        merchant: c.merchant,
        account: c.account,
        tool: c.tool,
        statusTool: c.statusTool,
    };
    if (c.version === 1)
        return Object.freeze({ version: 1, ...adapter });
    const key = c.receiptKey;
    if (!object(key) ||
        Object.keys(key).length !== 3 ||
        !id(key.kid) ||
        !id(key.audience) ||
        typeof key.x !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(key.x) ||
        Buffer.from(key.x, "base64url").toString("base64url") !== key.x) {
        throw Error("The purchase adapter requires a pinned Ed25519 public key and audience");
    }
    const receiptKey = Object.freeze({ kid: key.kid, audience: key.audience, x: key.x });
    return Object.freeze({ version: 2, ...adapter, receiptKey });
}
export function contractHash(contract) {
    return contract ? createHash("sha256").update(stable(contract)).digest("hex") : null;
}
export function orderFacts(contract, input, attempt) {
    const keys = ["sku", "quantity", "unit", "amountMinor", "currency", "memo"];
    if (!object(input) ||
        Object.keys(input).some((k) => !keys.includes(k)) ||
        !id(input.sku) ||
        !id(input.unit) ||
        !amount(input.quantity) ||
        input.quantity === 0 ||
        !amount(input.amountMinor) ||
        typeof input.currency !== "string" ||
        !/^[A-Z]{3}$/.test(input.currency) ||
        (input.memo !== undefined && (typeof input.memo !== "string" || input.memo.length > 500)) ||
        !id(attempt.intentId) ||
        !id(attempt.attemptId) ||
        !id(attempt.providerKey) ||
        !/^[a-f0-9]{64}$/.test(attempt.payloadHash))
        throw Error("Invalid purchase facts or attempt binding");
    return Object.freeze({
        version: 1,
        merchant: contract.merchant,
        account: contract.account,
        sku: input.sku,
        quantity: input.quantity,
        unit: input.unit,
        amountMinor: input.amountMinor,
        currency: input.currency,
        intentId: attempt.intentId,
        attemptId: attempt.attemptId,
        providerKey: attempt.providerKey,
        payloadHash: attempt.payloadHash,
    });
}
/** Only an authenticated structured response for the complete binding may
 * close an order. Empty, stale and provisional records never enable replay. */
export function checkOrder(binding, proof, now = Date.now()) {
    if (!object(proof))
        return { status: "pending" };
    for (const [k, v] of Object.entries(binding)) {
        if (!Object.hasOwn(proof, k) || proof[k] !== v)
            return { status: "disputed" };
    }
    if (!amount(now) ||
        !amount(proof.observedAt) ||
        proof.observedAt < now - 300_000 ||
        proof.observedAt > now + 5_000 ||
        proof.status === "pending" ||
        proof.final !== true)
        return { status: "pending" };
    if (proof.status === "applied" && id(proof.reference))
        return { status: "applied", reference: proof.reference };
    if (proof.status === "absent" && proof.reference === undefined)
        return { status: "absent" };
    return { status: "disputed" };
}
