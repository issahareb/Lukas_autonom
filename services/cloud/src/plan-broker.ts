// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Optional, isolated service for an approved vendor integration. The cloud
 * app never mounts this listener or gains access to the broker's signing
 * key. A vendor implementation must be supplied explicitly at startup.
 */
import { createPublicKey, type KeyObject } from "node:crypto";
import type { IncomingMessage, RequestListener } from "node:http";
import { jwtVerify, SignJWT } from "jose";
import { parseStrictJson } from "@workspace/lukas-core/agent/strict-json";
import type { Db } from "./db";
import type { PlanCheckpoint } from "./plan-continuation";
import { planSettings, planWire, type PlanProvider } from "./plan-provider";
import { digest } from "./secrets";

type BoundTurn = PlanCheckpoint & { model: string };
type Step = BoundTurn & { step: string; idempotencyKey: string; bodyHash: string; scope: "step" };
type Permission = { account: string; scope: "available"; models: string[] } |
  BoundTurn & { scope: "continuation" } | Step;
type Prompt = Parameters<PlanProvider["respond"]>[1];

/** No ordinary API credential or device sign-in is an accepted vendor grant. */
export interface ApprovedPlanVendor {
  // Check deployment, subscription, user consent, model and revocation.
  // Return a stable, opaque non-secret link/version or undefined on denial.
  binding(permission: Readonly<Permission>, signal: AbortSignal): Promise<string | undefined>;
  // Recheck the same link at dispatch. Never retry or use another account.
  respond(permission: Readonly<Step>, binding: string, prompt: Prompt,
    signal: AbortSignal): ReturnType<PlanProvider["respond"]>;
}

const { UUID, ID, BILLING, only, checkpoint, operationId, prepare, completed } = planWire;
function check(value: unknown): asserts value {
  if (!value) throw Error("broker_denied");
}

const schema = `
CREATE TABLE IF NOT EXISTS plan_broker_receipts (
  receipt text PRIMARY KEY, binding text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS plan_broker_expiry ON plan_broker_receipts(expires_at);`;
const seconds = () => Math.floor(Date.now() / 1000);

async function verify(jwt: string, key: KeyObject, kind: string, issuer: string, audience: string) {
  const { payload, protectedHeader } = await jwtVerify(jwt, key, {
    algorithms: ["EdDSA"], typ: "lukas-plan-" + kind + "+jwt", issuer, audience,
    requiredClaims: ["sub", "iat", "exp"], maxTokenAge: 60,
  });
  for (const part of jwt.split(".").slice(0, 2)) parseStrictJson(Buffer.from(part, "base64url").toString("utf8"));
  const { iat, exp, sub } = payload;
  check(Object.keys(protectedHeader).every(k => k === "alg" || k === "typ") &&
    payload.aud === audience && payload.billing === BILLING && typeof sub === "string" && UUID.test(sub) &&
    typeof iat === "number" && Number.isSafeInteger(iat) && iat <= seconds() &&
    typeof exp === "number" && Number.isSafeInteger(exp) && exp > iat && exp - iat <= 60 && exp > seconds());
  return { payload, account: sub, expires: exp };
}

async function body(req: IncomingMessage, max: number, signal: AbortSignal) {
  check(!req.headers["content-encoding"] && Number(req.headers["content-length"] ?? 0) <= max);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    signal.throwIfAborted();
    check(Buffer.isBuffer(chunk) && (size += chunk.length) <= max);
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
}

function parseScope(p: Record<string, unknown>, account: string, client: string, models: Set<string>, execute: boolean): Permission {
  const fields = ["iss", "sub", "aud", "iat", "exp", "jti", "billing", "scope"];
  const { scope, model, turn, conversation, message, revision, step, idempotencyKey, bodyHash } = p;
  if (scope === "available") {
    check(!execute && only(p, [...fields, "models"]) && Array.isArray(p.models) && p.models.length > 0 &&
      p.models.length <= 100 && p.models.every(name => models.has(name)));
    return { account, scope, models: p.models };
  }
  check(typeof model === "string" && models.has(model) && typeof turn === "string" &&
    typeof conversation === "number" && typeof message === "number" && typeof revision === "number");
  const point = checkpoint({ account, turn, conversation, message, revision });
  fields.push(...Object.keys(point), "model");
  if (scope === "continuation") {
    check(!execute && only(p, fields));
    return { account, scope, ...point, model };
  }
  check(scope === "step" && only(p, [...fields, "step", "bodyHash", "idempotencyKey", ...(execute ? ["grant"] : [])]) &&
    typeof step === "string" && ID.test(step) && typeof bodyHash === "string" && /^[0-9a-f]{64}$/.test(bodyHash) &&
    typeof idempotencyKey === "string" && idempotencyKey === operationId(client, { account, ...point }, step));
  return { account, scope, ...point, model, step, idempotencyKey, bodyHash };
}

/** Return a Node HTTP listener for a dedicated TLS service. Never opens a
 * socket by itself. Only a configured broker creates its own receipt table. */
export async function createPlanBroker(db: Db, vendor: ApprovedPlanVendor | undefined,
  env: NodeJS.ProcessEnv = process.env): Promise<RequestListener | undefined> {
  const settings = planSettings(env, "broker");
  if (!settings || typeof vendor?.binding !== "function" || typeof vendor.respond !== "function") return;
  const { origin, signer, verifier, models, client } = settings;
  const brokerKey = createPublicKey(signer);
  await db.query(schema);

  // The unique insert commits before any external model action. After an
  // ambiguous outcome no restarted instance can dispatch the same step.
  async function burn(id: string, lifetime: number) {
    const saved = await db.query(`INSERT INTO plan_broker_receipts(receipt, binding, expires_at)
      VALUES($1,'',now()+$2*interval '1 second') ON CONFLICT DO NOTHING`, [digest(id), lifetime]);
    check(saved.rowCount === 1);
  }

  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const abort = new AbortController();
    const execute = req.url === "/v1/plan/execute";
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(execute ? 120_000 : 8_000)]);
    res.once("close", () => abort.abort());
    try {
      check(req.method === "POST" && (execute || req.url === "/v1/plan/authorize") &&
        req.headers["content-type"] === (execute ? "application/json" : "application/jwt"));
      const proof = execute ? /^Bearer ([\w.-]{1,12000})$/.exec(req.headers.authorization ?? "")?.[1] :
        await body(req, 16384, signal);
      check(proof);
      const { payload, account, expires } = await verify(proof, verifier, execute ? "execute" : "authorize", client, origin);
      check(typeof payload.jti === "string" && UUID.test(payload.jti));
      const permission = Object.freeze(parseScope(payload, account, client, models, execute));
      await db.query("DELETE FROM plan_broker_receipts WHERE expires_at <= now()");
      await burn("nonce:" + client + ":" + payload.jti, 120);
      signal.throwIfAborted();
      const binding = await vendor.binding(permission, signal);
      check(typeof binding === "string" && binding.length > 0 && binding.length <= 1024);
      const operation = digest(JSON.stringify([client, permission, binding]));
      if (permission.scope !== "available") {
        const { turn, conversation, message, model } = permission;
        const id = digest(JSON.stringify(["turn", client, account, turn]));
        const pin = digest(JSON.stringify([conversation, message, model, binding]));
        if (permission.scope === "continuation") {
          await db.query(`INSERT INTO plan_broker_receipts(receipt, binding, expires_at)
            VALUES($1,$2,now()+interval '48 hours') ON CONFLICT DO NOTHING`, [id, pin]);
        }
        check((await db.query("SELECT 1 FROM plan_broker_receipts WHERE receipt=$1 AND binding=$2 AND expires_at>now()",
          [id, pin])).rowCount === 1);
      }
      signal.throwIfAborted();
      check(seconds() < expires);
      let result;
      if (execute) {
        check(permission.scope === "step" && typeof payload.grant === "string" && payload.grant.length <= 4096 &&
          req.headers["idempotency-key"] === permission.idempotencyKey);
        const grant = await verify(payload.grant, brokerKey, "grant", origin, client);
        check(grant.account === account && grant.payload.allowed === true && grant.payload.operation === operation);
        const raw = await body(req, 32 * 1024 * 1024, signal);
        check(digest(raw) === permission.bodyHash);
        const parsed = JSON.parse(raw);
        const prompt = { model: permission.model, step: permission.step, instructions: parsed.instructions,
          input: parsed.input, tools: parsed.tools };
        const prepared = prepare(prompt);
        check(prepared.body === raw);
        await burn("step:" + permission.idempotencyKey, 48 * 3600);
        signal.throwIfAborted();
        check(seconds() < expires && seconds() < grant.expires);
        const reply = await vendor.respond(permission, binding, prompt, signal);
        result = completed(reply, prepared.names, prepared.previous);
      }
      signal.throwIfAborted();
      const now = seconds();
      const jwt = await new SignJWT({ request: digest(proof), allowed: true, billing: BILLING, operation, result })
        .setProtectedHeader({ alg: "EdDSA", typ: "lukas-plan-" + (execute ? "result" : "grant") + "+jwt" })
        .setIssuer(origin).setAudience(client).setSubject(account).setIssuedAt(now).setExpirationTime(now + 60).sign(signer);
      check(jwt.length <= (execute ? 2 * 1024 * 1024 : 4096));
      res.writeHead(200, { "Content-Type": "application/jwt" });
      res.end(jwt);
    } catch {
      if (!res.headersSent) res.statusCode = 403;
      res.end();
    }
  };
}
