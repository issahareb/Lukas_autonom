// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libTeamBatchMessages as localizedCopy } from "../locales/de";

import { AsyncLocalStorage } from "node:async_hooks";
import { toolArguments } from "@workspace/lukas-core/agent/strict-json";
import { withDelegationHolds } from "@workspace/lukas-core/usage/delegation-budget";
import { runToolBatch } from "./tool-batch";

type Call = { name: string; arguments: string };
type Options = {
  signal?: AbortSignal;
  stopped?: () => boolean;
  concurrency?: number;
};
type Profiles = Record<string, { tools: string[] }>;
const audited = new Set([
  "query_memory",
  "fetch_url",
  "web_search",
  "browse_page",
  "github_read_path",
  "github_search_code",
  "get_trading_stats",
]);

export function safeReader(profile?: { tools: string[] }) {
  return (
    !!profile &&
    Array.isArray(profile.tools) &&
    profile.tools.every((t) => audited.has(t))
  );
}

const repairSize = 3;
type Within = <R>(i: number, work: () => Promise<R>) => Promise<R>;
const repairs = new AsyncLocalStorage<Within>();

function helperCount(call: Call) {
  const name =
    call.name === "mcp_call" ? toolArguments(call.arguments)?.tool : call.name;
  return name === "ask_subagent" ? 1 : name === "fix_error" ? repairSize : 0;
}

// A repair is one tool call with three distinct sequential roles. Reserve for
// all of them before dispatch, including automated repairs outside a chat.
export function withRepairBudget<R>(
  work: (within: Within) => Promise<R>,
): Promise<R> {
  const scheduled = repairs.getStore();
  if (scheduled) return work(scheduled);
  if (process.env.LUKAS_SUBAGENT_RESERVE_MICROUSD !== undefined)
    return withDelegationHolds(repairSize, work);
  return work((_i, invoke) => invoke());
}

/** Only trusted, built-in profiles with an entirely audited tool list can
 * overlap. Database-defined helpers, nested discovery and shell-capable roles
 * remain barriers even if they call themselves reviewers. */
export async function runTeamBatch<C extends Call, R>(
  calls: C[],
  execute: (c: C) => Promise<R>,
  opts: Options = {},
): Promise<R[]> {
  if (
    process.env.LUKAS_SUBAGENT_RESERVE_MICROUSD === undefined ||
    !calls.some(helperCount)
  )
    return runToolBatch(calls, execute, opts);
  opts.signal?.throwIfAborted();
  const { SUBAGENTS } = await import("./subagent-profiles");
  return budgetedBatch(calls, execute, opts, SUBAGENTS);
}

export async function budgetedBatch<C extends Call, R>(
  calls: C[],
  execute: (c: C) => Promise<R>,
  opts: Options,
  profiles: Profiles,
): Promise<R[]> {
  const members = calls.filter(helperCount);
  if (!members.length) return runToolBatch(calls, execute, opts);
  let total = 0;
  const indices = new Map(
    members.map((c) => {
      const first = total;
      const count = helperCount(c);
      total += count;
      return [c, { first, count }] as const;
    }),
  );
  if (indices.size !== members.length)
    throw Error("Duplicate delegation object");
  const budgetedReader = (c: C) => {
    if (c.name !== "ask_subagent") return false;
    const id = toolArguments(c.arguments)?.agent;
    return (
      typeof id === "string" &&
      Object.hasOwn(profiles, id) &&
      safeReader(profiles[id])
    );
  };
  return withDelegationHolds(total, (within) =>
    runToolBatch(
      calls,
      (c) => {
        const plan = indices.get(c);
        if (!plan) return execute(c);
        if (plan.count === 1) return within(plan.first, () => execute(c));
        return repairs.run(
          (i, invoke) => {
            if (!Number.isInteger(i) || i < 0 || i >= plan.count)
              throw Error(localizedCopy.budgetedBatchInvalidRepairPhase);
            return within(plan.first + i, invoke);
          },
          () => execute(c),
        );
      },
      { ...opts, budgetedReader },
    ),
  );
}
