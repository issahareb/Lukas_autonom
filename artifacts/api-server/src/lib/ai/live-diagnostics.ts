// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
type Json = Record<string, unknown>;
type DiagnosticConnection = { headers: Record<string, string> };

export function object(value: unknown): Json | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;
}
function safeLiveProviderMessage(
  value: unknown, path: string, connection: DiagnosticConnection, body?: unknown,
): string {
  if (typeof value !== "string") return "";
  let message = value.slice(0, 20_000);
  const secrets = new Set<string>();
  const add = (candidate: unknown) => { if (typeof candidate === "string" && candidate.length >= 4) secrets.add(candidate); };
  add(connection.headers.Authorization);
  add(connection.headers.Authorization?.replace(/^Bearer\s+/i, ""));
  for (const [name, candidate] of Object.entries(process.env)) {
    if (/(?:^|_)(?:KEY|SECRET|TOKEN|PASSWORD|PASS)$/i.test(name)) add(candidate);
  }
  const encodedId = path.match(/^\/live\/sessions\/([^/?]+)/)?.[1];
  if (encodedId) { add(encodedId); try { add(decodeURIComponent(encodedId)); } catch {} }
  const collect = (node: unknown, sensitive = false, depth = 0): void => {
    if (depth > 8) return;
    if (typeof node === "string") { if (sensitive) add(node); return; }
    if (Array.isArray(node)) { for (const item of node.slice(0, 128)) collect(item, sensitive, depth + 1); return; }
    const record = object(node); if (!record) return;
    for (const [key, item] of Object.entries(record)) {
      collect(item, sensitive || /instructions|input|content|sdp|token|authorization|session_id|call_id|api_key|secret|password/i.test(key), depth + 1);
    }
  };
  collect(body);
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) message = message.split(secret).join("[redacted]");
  message = message
    .replace(/(?:https?|wss?|sip|sips):\S+/gi, "[url]")
    .replace(/\b(?:sk|ek|whsec|sess|session|call|live|req|proj|org)[_-][A-Za-z0-9_-]{6,}\b/g, "[id]")
    .replace(/"[^"]*(?:"|$)|`[^`]*(?:`|$)|“[^”]*(?:”|$)|‘[^’]*(?:’|$)/g, "[quoted]")
    .replace(/(^|[\s([{:=])'[^']*(?:'|$)/g, "$1[quoted]")
    .replace(/[A-Za-z0-9_+/=-]{24,}/g, "[token]")
    .replace(/\+?\b\d{7,}\b/g, "[number]")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ").trim();
  return message.length > 500 ? message.slice(0, 499) + "…" : message;
}
export function liveApiFailure(path: string, status: number, data: unknown, connection: DiagnosticConnection, body?: unknown) {
  const error = object(object(data)?.error);
  const pick = (value: unknown, allowed: readonly string[]) =>
    typeof value === "string" && allowed.includes(value) ? value : "unknown";
  const code = pick(error?.code, [
    "invalid_request_error", "invalid_value", "invalid_parameter", "unsupported_parameter", "unknown_parameter",
    "missing_required_parameter", "model_not_found", "unsupported_model", "permission_denied", "insufficient_quota",
    "rate_limit_exceeded", "session_not_found", "call_not_found", "session_already_accepted", "unsupported_voice",
    "invalid_model", "invalid_api_key", "billing_hard_limit_reached", "organization_restricted", "credit_balance_exhausted", "srtp_required",
  ]);
  const errorType = pick(error?.type, [
    "invalid_request_error", "authentication_error", "permission_error", "rate_limit_error", "server_error", "insufficient_quota",
  ]);
  const param = pick(error?.param, [
    "session", "session.type", "session.model", "session.audio", "session.audio.output", "session.audio.output.voice",
    "session.delegation", "session.delegation.type", "session.instructions", "session.store", "session_id",
    "model", "type", "audio", "audio.output.voice", "voice", "delegation", "delegation.type", "instructions", "store",
    "transport", "transport.type", "transport.sdp",
  ]);
  // Provider messages can echo private input. Restrict diagnostics to classifications when a privacy profile is active.
  const message = typeof error?.message === "string" ? error.message.slice(0, 4000).toLowerCase() : "";
  const hints = {
    credit: /credit|billing|balance|payment/.test(message),
    quota: /quota|rate.?limit|capacity/.test(message),
    model: /model/.test(message),
    voice: /voice/.test(message),
    session: /session|call/.test(message),
    unsupported: /unsupported|not supported|does not support|unknown parameter/.test(message),
    missing: /missing|required/.test(message),
    invalid: /invalid|expected/.test(message),
    access: /permission|access|authorized|verification|verified/.test(message),
    expired: /expired|no longer|not found|does not exist/.test(message),
  };
  const operation = path === "/live/sessions" ? "create" :
    path.endsWith("/accept") ? "sip_accept" : path.endsWith("/reject") ? "sip_reject" :
    path.endsWith("/hangup") ? "sip_hangup" : "request";
  return { operation, status, code, errorType, param, hints, message:
    (process.env.LUKAS_MODEL_PRIVACY ?? "standard").trim().toLowerCase() === "standard"
      ? safeLiveProviderMessage(error?.message, path, connection, body) : "[redacted]" };
}
