// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Optional wire format for an approved hosted grant that permits Responses.
 * This module cannot sign in, acquire tokens or send a network request. The
 * deployment-specific grant service alone may perform authenticated dispatch.
 */
import { parseStrictJson } from "@workspace/lukas-core/agent/strict-json";
import type { ApprovedPlanVendor } from "./plan-broker";
import { planWire } from "./plan-provider";
import { digest } from "./secrets";

type Permission = Parameters<ApprovedPlanVendor["binding"]>[0];
type Step = Parameters<ApprovedPlanVendor["respond"]>[0];
type Json = Record<string, unknown>;

/** Local, opaque identifiers only. Link/version change on any relinking. */
type Link = Readonly<{ account: string; link: string; version: number }>;
type Grant = Link & {
  billing: "chatgpt_subscription_only"; cloud: true; expiresAt: number; models: string[];
};
export interface ApprovedGrantSource {
  inspect(permission: Permission, signal: AbortSignal): Promise<Grant | undefined>;
  // Recheck the user link, permission and limits at dispatch. The authorized
  // integration owns all credentials. Send once, with redirects and retries off.
  dispatch(permission: Step, expected: Link, request: Request): Promise<Response>;
}

const endpoint = "https://api.openai.com/v1/responses";
const { only, UUID, BILLING, prepare, completed } = planWire;
const object = (v: unknown): v is Json => typeof v === "object" && !!v && !Array.isArray(v);
const denied = () => Error("chatgpt_cloud_grant_unavailable");
function check(value: unknown): asserts value {
  if (!value) throw denied();
}

async function current(source: ApprovedGrantSource, permission: Permission, signal: AbortSignal) {
  signal.throwIfAborted();
  const grant = await source.inspect(permission, signal);
  signal.throwIfAborted();
  check(grant && only(grant, ["account", "link", "version", "billing", "cloud", "expiresAt", "models"]) &&
    grant.billing === BILLING && grant.cloud === true && grant.account === permission.account &&
    UUID.test(grant.account) && typeof grant.link === "string" && UUID.test(grant.link) &&
    Number.isSafeInteger(grant.version) && grant.version > 0 &&
    Number.isSafeInteger(grant.expiresAt) && grant.expiresAt > Date.now() &&
    Array.isArray(grant.models) && (permission.scope === "available"
      ? permission.models.some(m => grant.models.includes(m)) : grant.models.includes(permission.model)));
  const expected = Object.freeze({ account: grant.account, link: grant.link, version: grant.version });
  return { expected, binding: digest(JSON.stringify(expected)), expiresAt: grant.expiresAt };
}

function output(response: unknown, names: Set<string>, previous: Set<string>) {
  check(object(response) && response.status === "completed" && response.error == null &&
    response.incomplete_details == null && Array.isArray(response.output));
  const text: string[] = [], calls: Json[] = [];
  for (const item of response.output) {
    check(object(item) && (item.status == null || item.status === "completed"));
    if (item.type === "reasoning") continue;
    if (item.type === "function_call") {
      check(item.namespace === "lukas");
      calls.push({ id: item.call_id, name: item.name, arguments: item.arguments });
      continue;
    }
    check(item.type === "message" && item.role === "assistant" && Array.isArray(item.content));
    for (const part of item.content) {
      check(object(part));
      const value = part.type === "output_text" ? part.text : part.type === "refusal" ? part.refusal : undefined;
      check(typeof value === "string");
      text.push(value);
    }
  }
  return completed({ text: text.join("\n"), calls }, names, previous);
}

// Bound the stream and each event separately. Never act on deltas, pending
// tool arguments or a stream that ended without response.completed.
async function readStream(response: Response, names: Set<string>, previous: Set<string>, signal: AbortSignal) {
  if (response.status !== 200 || response.redirected || (response.url && response.url !== endpoint) ||
      !response.body || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "text/event-stream") {
    await response.body?.cancel();
    throw denied();
  }
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  let event: string | undefined, data: string[] = [];
  let total = 0, size = 0, line = "", ignoreLf = false;
  function consume() {
    const currentLine = line;
    line = "";
    if (!currentLine) {
      size = 0;
      const name = event;
      event = undefined;
      if (!data.length) return;
      const message = parseStrictJson(data.join("\n"));
      data = [];
      check(object(message) && typeof message.type === "string" && (!name || name === message.type) &&
        message.error == null && !(object(message.response) && message.response.error != null) &&
        !["response.failed", "response.incomplete", "response.cancelled", "error"].includes(message.type));
      if (message.type === "response.completed") return output(message.response, names, previous);
    } else if (currentLine.startsWith("event:")) {
      check(event === undefined);
      event = currentLine.slice(6).trim();
    } else if (currentLine.startsWith("data:")) {
      check(data.length < 65536);
      data.push(currentLine.slice(5).replace(/^ /, ""));
    }
    return undefined;
  }
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      check(!done && (total += value.byteLength) <= 64 * 1024 * 1024);
      const chunk = decoder.decode(value, { stream: true });
      let start = 0;
      for (let i = 0; i < chunk.length; i++) {
        const c = chunk[i];
        if (ignoreLf && c === "\n") { start = i + 1; ignoreLf = false; continue; }
        ignoreLf = c === "\r";
        if (!ignoreLf && c !== "\n") continue;
        const segment = chunk.slice(start, i);
        start = i + 1;
        check((size += Buffer.byteLength(segment) + 1) <= 16 * 1024 * 1024);
        line += segment;
        const result = consume();
        if (result) return result;
      }
      const rest = chunk.slice(start);
      check((size += Buffer.byteLength(rest)) <= 16 * 1024 * 1024);
      line += rest;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

export function responsesVendor(source: ApprovedGrantSource): ApprovedPlanVendor {
  check(typeof source?.inspect === "function" && typeof source.dispatch === "function");
  return {
    async binding(permission, signal) {
      try { return (await current(source, permission, signal)).binding; }
      catch { return; }
    },
    async respond(permission, binding, prompt, signal) {
      try {
        check(permission.scope === "step" && permission.model === prompt.model && permission.step === prompt.step);
        const { body, names, previous } = prepare(prompt);
        check(digest(body) === permission.bodyHash);
        // Use the canonical snapshot even if a caller mutates the original
        // arrays while the source rechecks the authorized user and model.
        const { model, instructions, input, tools } = JSON.parse(body);
        const payload = JSON.stringify({ model, instructions, input, store: false, stream: true,
          ...(tools.length && { tools: [{ type: "namespace", name: "lukas",
            description: "Lukas functions subject to account permissions and approvals.",
            tools: tools.map((tool: Json) => ({ ...tool, strict: false })) }] }) });
        check(Buffer.byteLength(payload) <= 32 * 1024 * 1024);
        const grant = await current(source, permission, signal);
        check(grant.binding === binding && grant.expiresAt > Date.now());
        const request = new Request(endpoint, { method: "POST", redirect: "error", cache: "no-store",
          credentials: "omit", signal, body: payload,
          headers: { accept: "text/event-stream", "content-type": "application/json" } });
        const response = await source.dispatch(permission, grant.expected, request);
        return await readStream(response, names, previous, signal);
      } catch { throw denied(); }
    },
  };
}
