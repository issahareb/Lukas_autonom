// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { modelRoutePolicyMessages as localizedCopy } from "../locales/de.ts";
import { parseStrictJson } from "../agent/strict-json.ts";

// Only trusted application code assigns a category. User prompts cannot relax it.
export function checkRoute(route: {model: string; provider: string}, category: string, base?: string) {
  const raw = process.env.LUKAS_ROUTE_POLICY;

  const denied = () => new Error(localizedCopy.deniedCheckRouteModelPolicyRefusesRoute);
  const profile = process.env.LUKAS_MODEL_PRIVACY?.trim().toLowerCase() ?? "standard";
  if (profile === "loopback") {
    if (route.provider !== "local" || !base) throw denied();
    const url = new URL(base);
    if (!["http:","https:"].includes(url.protocol) || !["127.0.0.1","[::1]"].includes(url.hostname) ||
        url.username || url.password || url.search || url.hash) throw denied();
  } else if (profile === "restricted") {
    if (raw === undefined) throw denied();
  } else if (profile !== "standard") throw denied();
  if (raw === undefined) return;
  const parsed = parseStrictJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw denied();
  const rules = parsed as Record<string, unknown>;
  if (profile === "restricted" && (category === "*" || !Object.hasOwn(rules, category))) throw denied();
  const entries = Object.hasOwn(rules, category) ? rules[category] : rules["*"];
  if (!Array.isArray(entries) || !entries.every(item => typeof item === "string" || (Array.isArray(item) && item.length === 2 && item.every(v => typeof v === "string")))) throw denied();
  // "local" is also used for remote compatible APIs. Pin their exact endpoint.
  const key = route.provider + ":" + route.model;
  if (route.provider !== "local") {
    if (!entries.includes(key)) throw denied();
    return;
  }
  if (!base) throw denied();
  const url = new URL(base);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== "https:" && !(url.protocol === "http:" &&
        ["127.0.0.1", "[::1]"].includes(url.hostname)))) throw denied();
  if (!entries.some(item => Array.isArray(item) && item[0] === key && item[1] === url.href)) throw denied();
}
