// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { AsyncLocalStorage } from "node:async_hooks";

const background = new Set(["autonomie", "moltbook", "reflexion"]);
const scope = new AsyncLocalStorage<{
  account: string | undefined;
  closed: boolean;
}>();

export class SpendingDenied extends Error {
  constructor() {
    super(
      "An active spending account or an explicitly approved free loopback model is required for this work.",
    );
    this.name = "SpendingDenied";
  }
}

/** Propagate the obligation independently of model-supplied input, labels and
 * telemetry. A child cannot select an interactive label to escape its parent. */
export async function inSpendScope<T>(
  source: string,
  work: () => Promise<T>,
): Promise<T> {
  if (!background.has(source) || scope.getStore()) return work();
  const entry = { account: process.env.LUKAS_SPEND_ACCOUNT, closed: false };
  return scope.run(entry, async () => {
    try {
      return await work();
    } finally {
      entry.closed = true;
    }
  });
}

function freeRoute(): [string, string] | undefined {
  const raw = process.env.LUKAS_FREE_LOCAL_ROUTE;
  if (
    !raw ||
    /^(?:true|yes|on|1)$/i.test(process.env.LUKAS_LOCAL_BILLABLE?.trim() ?? "")
  )
    return;
  try {
    const pair = JSON.parse(raw);
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !pair.every((v) => typeof v === "string" && v.trim() === v && v.length)
    )
      return;
    const url = new URL(pair[1]);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !["127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.href !== pair[1]
    )
      return;
    return [pair[0], pair[1]];
  } catch {
    return;
  }
}

/** Non-authoritative status for the dashboard and queue consumers. Never
 * use a successful preflight as a substitute for an atomic reservation. */
export async function backgroundSpending(): Promise<
  "missing" | "unavailable" | "local" | "available"
> {
  const account = process.env.LUKAS_SPEND_ACCOUNT;
  if (account === undefined) {
    const local = freeRoute();
    return local &&
      process.env.LUKAS_LOCAL_BASE_URL?.trim() === local[1] &&
      !process.env.LUKAS_LOCAL_API_KEY?.trim()
      ? "local"
      : "missing";
  }
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(account)) return "unavailable";
  try {
    const { pool } = await import("@workspace/db");
    const result = await pool.query(
      `SELECT 1 FROM lukas_spend_accounts a JOIN lukas_spend_routes r ON r.account_id=a.id
       WHERE a.id=$1 AND a.active AND a.expires_at>clock_timestamp() AND r.model<>''
         AND r.provider IN ('local','google','openai','anthropic')
         AND r.maximum_microusd<=a.limit_microusd-a.reserved_microusd LIMIT 1`,
      [account],
    );
    return result.rowCount === 1 ? "available" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function hasBackgroundBudget(): Promise<boolean> {
  const status = await backgroundSpending();
  return status === "local" || status === "available";
}

export function assertSpendingPolicy(
  source?: string,
  local?: { model: string; base?: string; key?: string },
  approvedLimit = false,
): void {
  const entry = scope.getStore();
  if (
    entry?.closed ||
    (entry && entry.account !== process.env.LUKAS_SPEND_ACCOUNT)
  )
    throw new SpendingDenied();
  if (approvedLimit || process.env.LUKAS_SPEND_ACCOUNT !== undefined) return;
  if (
    !entry &&
    !background.has(source ?? "") &&
    process.env.LUKAS_REQUIRE_MODEL_BUDGET !== "true"
  )
    return;
  const pair = freeRoute();
  if (
    local &&
    !local.key &&
    pair &&
    local.model === pair[0] &&
    local.base === pair[1]
  )
    return;
  throw new SpendingDenied();
}
