// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libBrowserServiceMessages as localizedCopy } from "../locales/de";
/** Railway browser RPC. This URL is operator configuration, never model input. */
export function browserServiceConfigured(): boolean {
  return Boolean(process.env.LUKAS_BROWSER_URL?.trim());
}

export async function browserServiceCall<T>(operation: "render" | "operate" | "search" | "search-independent" | "healthz" | "watch" | "takeover" | "control", input?: unknown): Promise<T> {
  const endpoint = process.env.LUKAS_BROWSER_URL?.trim();
  const token = process.env.LUKAS_BROWSER_TOKEN?.trim();
  if (!endpoint || !token) throw new Error(localizedCopy.browserServiceCallRailwayBrowserNotFullyConfigured);
  const base = new URL(endpoint);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) throw new Error(localizedCopy.browserServiceCallInvalidBrowserConfiguration);
  const controller = AbortSignal.timeout(operation === "healthz" ? 10000 : ["watch", "takeover", "control"].includes(operation) ? 45000 : 165000);
  try {
    const response = await fetch(new URL(`/${operation}`, base), {
      method: operation === "healthz" ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(operation === "healthz" ? {} : { body: JSON.stringify(input) }),
      signal: controller, redirect: "error",
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json() as T;
  } catch {
    // Never retry a form submission or silently route it through SSH.
    const failure = new Error(localizedCopy.browserServiceCallRailwayBrowserUnavailableJobInterrupted);
    // Keep a machine-readable signal even when the network error is redacted
    // and localized. A lost response cannot disprove a form submission.
    if (operation === "operate" || operation === "control") failure.name = "UnconfirmedAction";
    throw failure;
  }
}
