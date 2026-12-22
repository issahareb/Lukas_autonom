// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { z } from "zod";
import { encrypt, decrypt } from "../lib/vault";
import { mcpNetworkMode } from "../lib/mcp-contract";
import { providerJson } from "./providers";

const root = "https://registry.modelcontextprotocol.io/v0.1/servers";
const official = "io.modelcontextprotocol.registry/official";
const name = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9.-]+\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/);
const version = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9._+-]+$/);
const cursor = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[\x21-\x7e]+$/);
const search = z
  .object({
    search: z
      .string()
      .trim()
      .max(80)
      .regex(/^[\p{L}\p{N} ._@/-]*$/u),
    cursor: cursor.optional(),
  })
  .strict();
const selected = z.object({ name, version, url: z.string().max(500) }).strict();
const record = z.object({
  server: z.object({
    name,
    version,
    title: z.string().optional(),
    description: z.string().optional(),
    remotes: z.array(z.unknown()).max(64),
  }),
  _meta: z.object({
    [official]: z.object({
      status: z.literal("active"),
      isLatest: z.literal(true),
    }),
  }),
});
const remote = z.object({
  type: z.enum(["streamable-http", "sse"]),
  url: z.string().max(500),
  headers: z.array(z.unknown()).max(0).optional(),
  variables: z.record(z.string(), z.unknown()).optional(),
});
const plain = (s: string) =>
  s
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .trim()
    .slice(0, 240);
export const registryEnabled = () =>
  !!process.env.LUKAS_API_TOKEN?.trim() &&
  process.env.LUKAS_ISOLATED_WORKSPACE !== "workspace" &&
  mcpNetworkMode() === "standard" &&
  process.env.LUKAS_PLUGIN_REGISTRY !== "off";

// The official registry verifies publication namespaces. Never use a publisher's
// self-reported website, display name, icons or annotations as identity proof.
export function registryEntries(value: unknown) {
  const parsed = record.safeParse(value);
  if (!parsed.success) return [];
  const s = parsed.data.server;
  const domain = s.name
    .split("/")[0]
    .toLowerCase()
    .split(".")
    .reverse()
    .join(".");
  if (
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) ||
    /(?:^|\.)(?:internal|local|localhost|test|invalid|lan|home|onion|example)$/.test(
      domain,
    ) ||
    /(?:^|\.)xn--/.test(domain) ||
    domain === "github.io"
  )
    return [];
  const seen = new Set<string>();
  return s.remotes.flatMap((r) => {
    const item = remote.safeParse(r);
    if (!item.success || Object.keys(item.data.variables ?? {}).length)
      return [];
    const { url, type } = item.data;
    if (!/^https:\/\/[a-z0-9.-]+(?:\/[a-zA-Z0-9@._~+/-]*)?$/.test(url))
      return [];
    if (!URL.canParse(url)) return [];
    const target = new URL(url);
    if (
      (target.href !== url && target.href !== url + "/") ||
      !target.hostname.split(".").every((p) => p && !p.startsWith("xn--")) ||
      (target.hostname !== domain && !target.hostname.endsWith("." + domain)) ||
      seen.has(target.href)
    )
      return [];
    seen.add(target.href);
    return [
      {
        name: s.name,
        version: s.version,
        url: target.href,
        domain,
        type,
        title: plain(s.title || s.name.split("/")[1]).slice(0, 80),
        description: plain(s.description || ""),
      },
    ];
  });
}
async function request(path: string) {
  if (!registryEnabled()) throw Error("Registry disabled");
  return providerJson(root + path, { headers: { Accept: "application/json" } });
}
export async function browseRegistry(body: unknown) {
  const input = search.parse(body);
  const params = new URLSearchParams({ version: "latest", limit: "100" });
  if (input.search) params.set("search", input.search);
  if (input.cursor) params.set("cursor", input.cursor);
  const page = z
    .object({
      servers: z.array(z.unknown()).max(100),
      metadata: z.object({ nextCursor: cursor.nullish() }),
    })
    .parse(await request("?" + params));
  const next = page.metadata.nextCursor;
  return {
    entries: page.servers.flatMap(registryEntries),
    next: next && next !== input.cursor ? next : null,
  };
}

export async function checkListing(body: unknown) {
  const choice = selected.parse(body);
  const current = await request(
    "/" + encodeURIComponent(choice.name) + "/versions/latest",
  );
  const entry = registryEntries(current).find(
    (e) =>
      e.name === choice.name &&
      e.version === choice.version &&
      e.url === choice.url,
  );
  if (!entry) throw Error("Registry entry changed");
  // Manual slugs from slugify contain no dashes. This prefix persists the
  // public-network restriction across restart, reconnect and tool refresh.
  return {
    url: entry.url,
    name: entry.name,
    slug:
      "registry-" +
      createHash("sha256").update(entry.url).digest("hex").slice(0, 16),
  };
}

type Part = "tokens" | "clientInfo" | "verifier";
export function sealRegistry(
  id: number,
  origin: string,
  part: Part,
  value: unknown,
) {
  return encrypt(JSON.stringify({ id, origin, part, value }));
}
export function openRegistry<T>(
  id: number,
  origin: string,
  part: Part,
  stored: unknown,
): T {
  if (typeof stored !== "string") throw Error("Missing registry credential");
  const decoded = JSON.parse(decrypt(stored));
  if (decoded.id !== id || decoded.origin !== origin || decoded.part !== part)
    throw Error("Registry credential mismatch");
  return decoded.value as T;
}
