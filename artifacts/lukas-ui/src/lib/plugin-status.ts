// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Setup } from "@/components/provider-setup";

export type Connection = {
  id: string;
  ready: boolean;
  connected: boolean;
  revision: number;
  lastRead: string | null;
  pending: string | null;
  rule: {
    name: string;
    cents: number;
    currency: string;
    checked: string | null;
    failed: boolean | null;
  } | null;
};
export type Listing = {
  name: string;
  title: string;
  description: string;
  domain: string;
  url: string;
  version: string;
  type: string;
};
export type Remote = {
  name: string;
  url: string;
  id: number;
  status: string;
  enabled: boolean;
};
export type Status = {
  setup?: Setup;
  registry: boolean;
  servers: Remote[];
  plugins: Connection[];
  vault: boolean;
  studioTools: string[];
  studioEnv: boolean;
  writes: boolean;
  watching: boolean;
  cap: { currency: string; cents: number } | null;
  actions: {
    id: string;
    provider: string;
    campaign: string;
    account: string;
    operation: Operation;
    outcome: string;
    created_at: string;
    detail: { name: string; automatic: boolean };
  }[];
};
export type Campaign = {
  id: string;
  name: string;
  status: "active" | "paused" | "other";
  currency: string;
  clicks: number;
  spend: number | null;
  budget: number | null;
};
export type Data = {
  items?: { title: string; subtitle: string; href: string }[];
  campaigns?: Campaign[];
  account?: string;
  revision: number;
};
export type Operation = "pause" | "resume" | "watch" | "budget";
export const operations = {
  pause: "Pause campaign",
  resume: "Resume campaign",
  watch: "Set automatic pause",
  budget: "Set daily budget",
};
export type Review = {
  nonce: string;
  operation: Operation;
  name: string;
  account: string;
  id: string;
  budget: number | null;
  cents: number | null;
  currency: string;
  previous: Campaign["status"];
};
const base = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api/plugins";

export async function pluginApi(path = "", body?: unknown) {
  const token = localStorage.getItem("lukas_token");
  const response = await fetch(
    path === "register"
      ? import.meta.env.BASE_URL + "api/lukas/mcp"
      : base + path,
    {
      method: body === undefined ? "GET" : "POST",
      cache: "no-store",
      redirect: "error",
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
  if (!response.ok) throw Error("Unavailable");
  return response.json();
}

/** A connected service as the server reports it. Sign-in data never reaches the browser. */
export type Service = {
  id: number;
  app: string | null;
  name: string;
  url: string;
  status: "new" | "awaiting_auth" | "connected" | "error";
  lastError: string | null;
  tools: { name: string }[];
  readingTools: string[];
  permittedTools: string[];
  directTools: string[];
  accessRevision: string;
  riskTier: "R1" | "R2" | "R3";
  enabled: boolean;
};
export type PluginUse = {
  plugins: { id: string; reason: "used" | "mentioned" | "goal"; count: number }[];
  ready: string[];
};

export class RequestError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}

export async function lukasApi<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const token = localStorage.getItem("lukas_token");
  const response = await fetch(import.meta.env.BASE_URL.replace(/\/$/, "") + "/api/lukas" + path, {
    method,
    cache: "no-store",
    redirect: "error",
    headers: { ...(token ? { Authorization: "Bearer " + token } : {}), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new RequestError(typeof detail?.error === "string" ? detail.error : "Unavailable", response.status);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

/** look: find and read. act: also change things, each change with a question first. */
export type Access = "look" | "act";
const choiceKey = (id: string) => "lukas_plugin_access:" + id;
/*
 * The choice is made before the sign-in and applied after coming back. It stays in this tab, so a
 * link from somewhere else can open a window but never grant anything.
 */
export function rememberAccess(id: string, access: Access | null) {
  try {
    if (access) sessionStorage.setItem(choiceKey(id), access);
    else sessionStorage.removeItem(choiceKey(id));
  } catch { /* Without storage the window asks again after the sign-in. */ }
}
export function rememberedAccess(id: string): Access | null {
  try {
    const value = sessionStorage.getItem(choiceKey(id));
    return value === "look" || value === "act" ? value : null;
  } catch { return null; }
}

const same = (a: string[], b: string[]) => a.length === b.length && new Set([...a, ...b]).size === a.length;
/** Which of the two choices the stored grant matches. "own" is a selection made tool by tool. */
export function accessOf(service: Service): Access | "own" | "none" {
  if (!service.permittedTools.length) return "none";
  if (service.riskTier === "R1" || (service.riskTier === "R2" && !same(service.directTools, service.readingTools))) return "own";
  if (same(service.permittedTools, service.readingTools)) return "look";
  return same(service.permittedTools, service.tools.map(tool => tool.name)) ? "act" : "own";
}

export function grantAccess(service: Service, access: Access): Promise<Service> {
  return lukasApi<Service>(`/mcp/${service.id}`, "PATCH", {
    // The strictest level stays when someone chose it. Everything else asks before a change.
    ...(service.riskTier === "R1" ? { riskTier: "R2" } : {}),
    access: {
      version: 1,
      revision: service.accessRevision,
      tools: access === "act" ? service.tools.map(tool => tool.name) : service.readingTools,
      direct: service.riskTier === "R3" ? [] : service.readingTools,
    },
  });
}
