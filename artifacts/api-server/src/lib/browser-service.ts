// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { executions,attest } from "./execution";
import { unpack } from "@workspace/lukas-core/agent/execution-evidence";
import { sensitiveProfile } from "./sensitive-profile";
import { moduleEnabled } from "./modules";
import { createHash } from "node:crypto";
import { WALLET_TENANT } from "./wallet-scope";
import { libBrowserServiceMessages as localizedCopy } from "../locales/de";
/** Railway browser RPC. This URL is operator configuration, never model input. */
export function browserServiceConfigured(): boolean {
  return Boolean(process.env.LUKAS_BROWSER_URL?.trim());
}

let guards: { until: number; ok: boolean } | null = null;
/** Does this browser check single elements itself? An older one does not, and then every plan gets its card. */
export async function browserGuards(): Promise<boolean> {
  if (!browserServiceConfigured()) return false;
  if (guards && guards.until > Date.now()) return guards.ok;
  const ok = await browserServiceCall<{ schutz?: unknown }>("healthz").then(state => state?.schutz === 1, () => false);
  guards = { until: Date.now() + (ok ? 5 * 60_000 : 30_000), ok };
  return ok;
}

export async function browserServiceCall<T>(operation: "render" | "operate" | "search" | "search-independent" | "healthz" | "watch" | "takeover" | "control" | "study" | "film", input?: unknown): Promise<T> {
  if (["operate", "watch", "takeover", "control"].includes(operation) &&
      (!moduleEnabled("browser") || (sensitiveProfile !== "legacy" && sensitiveProfile !== "browser" && sensitiveProfile !== "broker")))
    throw Error("Interactive browsing is disabled");
  const endpoint = process.env.LUKAS_BROWSER_URL?.trim();
  const token = process.env.LUKAS_BROWSER_TOKEN?.trim();
  if (!endpoint || !token) throw new Error(localizedCopy.browserServiceCallRailwayBrowserNotFullyConfigured);
  const base = new URL(endpoint);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) throw new Error(localizedCopy.browserServiceCallInvalidBrowserConfiguration);
  const payload = input as { sitzung?: unknown; tresor?: unknown; schutz?: unknown; eingaben?: { art: string }[] } | undefined;
  const protectedCall = (operation === "operate" && Boolean(payload?.tresor)) ||
    (operation === "control" && payload?.eingaben?.some(e => e.art === "einsetzen"));
  if (sensitiveProfile !== "legacy" && (protectedCall ||
      (operation === "operate" && Object.keys((input as {zugang?: object})?.zugang ?? {}).length)))
    throw Error("Credential transfer is disabled");
  if (protectedCall && base.protocol !== "https:" && !["127.0.0.1", "[::1]", "localhost"].includes(base.hostname))
    throw new Error(localizedCopy.browserServiceCallInvalidBrowserConfiguration);
  // All four session operations share a server-derived namespace. Use a fresh
  // profile namespace so old unguarded profiles cannot reopen wallet content.
  if (typeof payload?.sitzung === "string") {
    if (!payload.sitzung || payload.sitzung.length > 200) throw new Error(localizedCopy.browserServiceCallInvalidBrowserConfiguration);
    input = { ...payload, sitzung: createHash("sha256").update(JSON.stringify([sensitiveProfile === "legacy" ? "v2" : "isolated-v1", WALLET_TENANT, payload.sitzung])).digest("hex") };
  }
  const controller = AbortSignal.timeout(operation === "healthz" ? 10000 : ["watch", "takeover", "control"].includes(operation) ? 45000 : 165000);
  try {
    if (protectedCall) {
      const probe = await fetch(new URL("/healthz", base), { redirect: "error", signal: AbortSignal.timeout(10000) });
      const capabilities = await probe.json() as { walletProtocol?: unknown } | null;
      if (!probe.ok || capabilities?.walletProtocol !== 2) throw Error("Wallet browser upgrade required");
    }
    // An address an older browser does not know: it refuses instead of working without the checks.
    const route = protectedCall ? "/wallet/v2/" + operation : payload?.schutz ? "/guarded/v1/" + operation : "/" + operation;
    const execution=operation==="operate"?executions.getStore():undefined;
    const executionTicket=execution && {action:execution.action,attempt:execution.attempt};
    const response = await fetch(new URL(route, base), {
      method: operation === "healthz" ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(operation === "healthz" ? {} : { body: JSON.stringify(executionTicket?{...(input as object),executionTicket}:input) }),
      signal: controller, redirect: "error",
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const raw=await response.json();
    if(!executionTicket)return raw as T;
    const result=unpack<T>(token,executionTicket,[route,input],raw);
    attest("browser_trace",undefined,result);
    return result;
  } catch {
    // Never retry a form submission or silently route it through SSH.
    const failure = new Error(localizedCopy.browserServiceCallRailwayBrowserUnavailableJobInterrupted);
    // Keep a machine-readable signal even when the network error is redacted
    // and localized. A lost response cannot disprove a form submission.
    if (operation === "operate" || operation === "control") failure.name = "UnconfirmedAction";
    throw failure;
  }
}
