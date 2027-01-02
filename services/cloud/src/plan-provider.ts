// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Optional server-to-server protocol owned by Lukas. This is NOT a public
 * OpenAI endpoint. Its counterparty must have independent authorization for
 * this deployment and this user's subscription. There is no device token,
 * ordinary API transport or model-router fallback here.
 */
import { createPrivateKey, createPublicKey, randomUUID, type KeyObject } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { parseStrictJson, toolArguments } from "@workspace/lukas-core/agent/strict-json";
import type { PlanCheckpoint } from "./plan-continuation";
import { digest } from "./secrets";

type Json = Record<string, unknown>;
type Prompt = { model: string; instructions: string; input: Json[]; tools: Json[]; step: string };
type Reply = { text: string; calls: { id: string; name: string; arguments: string }[] };
export interface PlanProvider {
  available(account: string, signal: AbortSignal): Promise<boolean>;
  permitsContinuation(key: PlanCheckpoint, signal?: AbortSignal, model?: string): Promise<boolean>;
  respond(key: PlanCheckpoint, request: Prompt, signal: AbortSignal): Promise<Reply>;
}

const BILLING = "chatgpt_subscription_only";
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ID = /^[A-Za-z0-9._:-]{1,256}$/;
const MODEL = /^[A-Za-z0-9._:-]{1,100}$/;
const secret = /\bbearer\s+\S{8,}|\bsk-[\w-]{16,}|\beyJ[\w-]{12,}\.[\w-]+\.[\w-]+|-----BEGIN [^-\n]*PRIVATE KEY-----|\b(?:password|passwort|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)\b(?:\\*["'])?\s*[:=]/i;
const object = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const only = (item: Json, fields: string[]) => Object.keys(item).every(k => fields.includes(k));
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error("chatgpt_cloud_provider_unavailable");
}

function checkpoint(key: PlanCheckpoint) {
  const { account, conversation, turn, message, revision } = key;
  requireValid(UUID.test(account) && UUID.test(turn) &&
    [conversation, message, revision].every(n => Number.isSafeInteger(n) && n > 0));
  return { conversation, turn, message, revision };
}

function prepare({ model, instructions, input, tools, step }: Prompt) {
  requireValid(typeof step === "string" && ID.test(step) && typeof instructions === "string" &&
    Array.isArray(input) && input.length > 0 && Array.isArray(tools));
  const names = new Set<string>(), previous = new Set<string>(), pending = new Set<string>();
  for (const tool of tools) {
    requireValid(only(tool, ["type", "name", "description", "parameters"]) && tool.type === "function" &&
      typeof tool.name === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(tool.name) && !names.has(tool.name) &&
      typeof tool.description === "string" && object(tool.parameters));
    names.add(tool.name);
  }
  let media = 0;
  for (const item of input) {
    if (item.type === "function_call") {
      requireValid(only(item, ["type", "namespace", "call_id", "name", "arguments"]) && item.namespace === "lukas" &&
        typeof item.call_id === "string" && ID.test(item.call_id) && !previous.has(item.call_id) &&
        typeof item.name === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(item.name) &&
        typeof item.arguments === "string" && toolArguments(item.arguments));
      previous.add(item.call_id);
      pending.add(item.call_id);
    } else if (item.type === "function_call_output") {
      requireValid(only(item, ["type", "call_id", "output"]) && typeof item.call_id === "string" &&
        pending.delete(item.call_id) && typeof item.output === "string");
    } else {
      requireValid(only(item, ["role", "content"]) && (item.role === "user" || item.role === "assistant"));
      if (typeof item.content === "string") continue;
      requireValid(item.role === "user" && Array.isArray(item.content) && item.content.length);
      for (const part of item.content) {
        requireValid(object(part));
        if (part.type === "input_text") {
          requireValid(only(part, ["type", "text"]) && typeof part.text === "string");
          continue;
        }
        const data = part.type === "input_image" ? part.image_url : part.file_data;
        requireValid(typeof data === "string" && (media += data.length) <= 16 * 1024 * 1024);
        if (part.type === "input_image") {
          requireValid(only(part, ["type", "image_url"]) && /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(data));
        } else {
          requireValid(part.type === "input_file" && only(part, ["type", "filename", "file_data"]) &&
            part.filename === "document.pdf" && /^data:application\/pdf;base64,JVBERi[A-Za-z0-9+/]+=*$/.test(data));
        }
      }
    }
  }
  // Serialize once before authorization. The grant binds these exact bytes.
  const body = JSON.stringify({ model, instructions, input, tools, store: false });
  requireValid(!pending.size && Buffer.byteLength(body) <= 32 * 1024 * 1024 && !secret.test(body));
  return { body, names, previous };
}

function completed(result: unknown, names: Set<string>, ids: Set<string>): Reply {
  requireValid(object(result) && only(result, ["text", "calls"]) && typeof result.text === "string" &&
    result.text.length <= 200_000 && Array.isArray(result.calls) && result.calls.length <= 64 &&
    (result.text.trim() || result.calls.length) && !secret.test(JSON.stringify(result)));
  const calls = result.calls.map(call => {
    requireValid(object(call) && only(call, ["id", "name", "arguments"]) &&
      typeof call.id === "string" && ID.test(call.id) && !ids.has(call.id) &&
      typeof call.name === "string" && names.has(call.name) && typeof call.arguments === "string" &&
      Buffer.byteLength(call.arguments) <= 262144);
    const args = toolArguments(call.arguments);
    requireValid(args && !secret.test(JSON.stringify(args)));
    ids.add(call.id);
    return { id: call.id, name: call.name, arguments: call.arguments };
  });
  return { text: result.text, calls };
}

async function readJwt(response: Response, max: number) {
  if (response.status !== 200 || response.redirected || !response.body ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/jwt" ||
      Number(response.headers.get("content-length")) > max) {
    await response.body?.cancel();
    throw Error("chatgpt_cloud_provider_unavailable");
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks).toString("utf8");
      requireValid((size += value.byteLength) <= max);
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
}

type Settings = { origin: string; client: string; signer: KeyObject; verifier: KeyObject; models: Set<string> };
function operationId(client: string, key: PlanCheckpoint, step: string) {
  return digest(JSON.stringify([client, key.account, key.conversation, key.turn, key.message, step]));
}

// The broker must enforce the same closed request and result shapes.
export const planWire = { BILLING, UUID, ID, only, checkpoint, prepare, completed, operationId };

function broker({ origin, client, signer, verifier, models }: Settings): PlanProvider {
  // The issuer signs the digest of our entire fresh request JWT, including
  // account, scope, nonce, turn, revision, model, step and exact payload hash.
  async function exchange(account: string, scope: Json, signal?: AbortSignal, execution?: {
    body: string; grant: string; expires: number; idempotencyKey: string;
  }) {
    requireValid(UUID.test(account));
    const timeout = AbortSignal.timeout(execution ? 120_000 : 8_000);
    const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
    stop.throwIfAborted();
    const purpose = execution ? "execute" : "authorize";
    const now = Math.floor(Date.now() / 1000);
    const proof = await new SignJWT({ ...scope, billing: BILLING, ...(execution ? { grant: execution.grant } : {}) })
      .setProtectedHeader({ alg: "EdDSA", typ: "lukas-plan-" + purpose + "+jwt" })
      .setIssuer(client).setAudience(origin).setSubject(account).setJti(randomUUID())
      .setIssuedAt(now).setExpirationTime(Math.min(now + 60, execution?.expires ?? Infinity)).sign(signer);
    stop.throwIfAborted();
    requireValid(!execution || execution.expires * 1000 > Date.now());
    const response = await fetch(origin + "/v1/plan/" + purpose, {
      method: "POST", redirect: "error", cache: "no-store", credentials: "omit", signal: stop,
      headers: {
        accept: "application/jwt",
        ...(execution ? { "content-type": "application/json", authorization: "Bearer " + proof,
          "idempotency-key": execution.idempotencyKey } : { "content-type": "application/jwt" }),
      },
      body: execution?.body ?? proof,
    });
    const jwt = await readJwt(response, execution ? 2 * 1024 * 1024 : 4096);
    const { payload, protectedHeader } = await jwtVerify(jwt, verifier, {
      algorithms: ["EdDSA"], typ: "lukas-plan-" + (execution ? "result" : "grant") + "+jwt",
      issuer: origin, audience: client, subject: account, requiredClaims: ["iat", "exp"], maxTokenAge: 60,
    });
    for (const part of jwt.split(".").slice(0, 2)) parseStrictJson(Buffer.from(part, "base64url").toString("utf8"));
    stop.throwIfAborted();
    const { iat, exp } = payload;
    requireValid(Object.keys(protectedHeader).every(k => k === "alg" || k === "typ") &&
      payload.aud === client && payload.request === digest(proof) && payload.allowed === true &&
      payload.billing === BILLING && typeof iat === "number" && Number.isSafeInteger(iat) &&
      typeof exp === "number" && Number.isSafeInteger(exp) && exp > iat && exp - iat <= 60 &&
      iat * 1000 <= Date.now() && exp * 1000 > Date.now());
    return { grant: jwt, expires: exp, result: payload.result };
  }
  return {
    async available(account, signal) {
      try { await exchange(account, { scope: "available", models: [...models] }, signal); return true; }
      catch { return false; }
    },
    async permitsContinuation(key, signal, model) {
      try {
        if (model === undefined && models.size === 1) model = [...models][0];
        if (!model || !models.has(model)) return false;
        await exchange(key.account, { scope: "continuation", ...checkpoint(key), model }, signal);
        return true;
      } catch { return false; }
    },
    async respond(key, request, signal) {
      try {
        const { model, step } = request, { account } = key;
        requireValid(models.has(model));
        const point = checkpoint(key);
        const { body, names, previous } = prepare(request);
        const idempotencyKey = operationId(client, { account, ...point }, step);
        const scope = { scope: "step", ...point, model, step, idempotencyKey, bodyHash: digest(body) };
        const { grant, expires } = await exchange(account, scope, signal);
        const { result } = await exchange(account, scope, signal, { body, grant, expires, idempotencyKey });
        return completed(result, names, previous);
      } catch {
        // Never leak provider diagnostics, user data or a service proof. The
        // caller must treat lost/malformed results as ambiguous, never retry.
        throw Error("chatgpt_cloud_provider_unavailable");
      }
    },
  };
}

/** Boot-time configuration only. No fallback to other provider variables. */
export function planSettings(env: NodeJS.ProcessEnv, role: "worker" | "broker"): Settings | undefined {
  const variable = (key: string) => env[(role === "worker" ? "LUKAS_CLOUD_PLAN_" : "LUKAS_BROKER_PLAN_") + key];
  if (variable("ENABLED") !== "on") return;
  try {
    const origin = variable("ORIGIN"), client = variable("CLIENT");
    if (!origin || !client || !ID.test(client) || origin.length > 261 || new URL(origin).origin !== origin ||
        !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(origin) ||
        /\.(?:localhost|local|internal|onion|lan)$/.test(origin)) return;
    const models = new Set((variable("MODELS") ?? "").split(",").map(m => m.trim()));
    if (models.size > 100 || ![...models].every(m => MODEL.test(m))) return;
    const privatePem = variable("SIGNING_KEY")?.replaceAll("\\n", "\n").trim();
    const publicPem = variable(role === "worker" ? "BROKER_KEY" : "CLIENT_KEY")?.replaceAll("\\n", "\n").trim();
    if (!privatePem?.startsWith("-----BEGIN PRIVATE KEY-----") || !publicPem?.startsWith("-----BEGIN PUBLIC KEY-----")) return;
    const signer = createPrivateKey(privatePem), verifier = createPublicKey(publicPem);
    if (signer.asymmetricKeyType !== "ed25519" || verifier.asymmetricKeyType !== "ed25519" ||
        verifier.equals(createPublicKey(signer))) return;
    return { origin, client, signer, verifier, models };
  } catch { return; }
}

export function configuredPlanProvider(env: NodeJS.ProcessEnv = process.env): PlanProvider | undefined {
  const settings = planSettings(env, "worker");
  return settings && broker(settings);
}
