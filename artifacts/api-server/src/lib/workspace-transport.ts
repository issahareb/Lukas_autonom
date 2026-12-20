// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Agent, fetch as transportFetch } from "undici";
import { workspaceTools } from "./workspace-tools";
import { isWorkspaceEndpoint } from "./workspace-endpoint";

// This transport is only for the host's stateless loopback bridge. Its
// process controls time available to the command. Reserve a short interval
// to return the result after that process has terminated. A shorter outer
// deadline (including cancellation) always wins.
const graceMs = 15_000;
const maxCommandSeconds = 1800;
const maxWait = maxCommandSeconds * 1000 + graceMs;

export function workspaceWaitMs(tool: string, seconds?: unknown): number {
  if (!workspaceTools.has(tool)) throw Error("Unknown workspace operation");
  // Transfers may include staging, verification and an atomic rename.
  if (tool !== "exec") return tool === "read_file" ? 75_000 : 315_000;
  const requested = seconds ?? 300;
  if (typeof requested !== "number" || !Number.isInteger(requested) ||
      requested < 5 || requested > maxCommandSeconds)
    throw Error("Invalid workspace command timeout");
  return requested * 1000 + graceMs;
}

// A JSON response may send no headers until the command exits. Undici's
// default five-minute limit can expire even if the SDK still has time.
// Keep the private dispatcher independent of the app-wide fetch defaults.
let agent: Agent | undefined;
export function workspaceFetch(endpoint: URL, signal?: AbortSignal) {
  if (!isWorkspaceEndpoint(endpoint))
    throw Error("Invalid isolated workspace endpoint");
  const href = endpoint.href;
  return async (url: string | URL, init?: RequestInit): Promise<Response> => {
    if (new URL(url).href !== href || new Headers(init?.headers).has("authorization"))
      throw Error("Unexpected workspace destination or credential");
    signal?.throwIfAborted();
    agent ??= new Agent({headersTimeout: maxWait, bodyTimeout: maxWait});
    const options = {
      ...init,
      dispatcher: agent,
      redirect: "error",
      signal: signal && init?.signal ? AbortSignal.any([signal, init.signal]) : signal ?? init?.signal,
    };
    return await transportFetch(href, options as Parameters<typeof transportFetch>[1]) as unknown as Response;
  };
}
