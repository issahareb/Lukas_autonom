// SPDX-License-Identifier: Apache-2.0
import { parseStrictJson } from "../agent/strict-json.ts";

type Environment = Record<string, string | undefined>;

/** Selecting this route suppresses other billable search providers even if
 * the API key is missing or the grant is locked. The key stays server-side. */
export function nimbleEnabled(env: Environment = process.env): boolean {
  return env.LUKAS_NIMBLE?.trim().toLowerCase() === "on";
}

export function nimblePublicWebAllowed(env: Environment = process.env): boolean {
  return ["global", "standard"].includes((env.LUKAS_MODEL_PRIVACY ?? "standard").trim().toLowerCase())
    && env.LUKAS_ROUTE_POLICY === undefined;
}

/** Exact HTTPS origin and path scope, never a tool-supplied template, pattern or callback. */
export function nimbleTemplates(raw?: string): (url: URL) => string | undefined {
  if (!raw?.trim()) return () => undefined;
  const parsed = parseStrictJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Error("Invalid Nimble templates");
  const rules = Object.entries(parsed).map(([prefix, name]) => {
    let url: URL;
    try { url = new URL(prefix); } catch { throw Error("Invalid Nimble template rule"); }
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash ||
        !url.pathname.endsWith("/") || url.href !== prefix || typeof name !== "string" ||
        !/^[\w-]{1,128}$/.test(name) ||
        /social|facebook|instagram|linkedin|tiktok|twitter|youtube|reddit|pinterest|threads|snapchat|^x_/i.test(name))
      throw Error("Invalid Nimble template rule");
    return { prefix, name };
  }).sort((a,b) => b.prefix.length - a.prefix.length);
  return url => rules.find(rule => url.href.startsWith(rule.prefix))?.name;
}
