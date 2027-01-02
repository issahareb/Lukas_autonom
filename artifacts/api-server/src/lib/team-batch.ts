// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libTeamBatchMessages as localizedCopy } from "../locales/de";

import { AsyncLocalStorage } from "node:async_hooks";
import { toolArguments } from "@workspace/lukas-core/agent/strict-json";
import { personalPlan } from "@workspace/lukas-core/model/plan-scope";
import { withDelegationHolds } from "@workspace/lukas-core/usage/delegation-budget";
import { runToolBatch, isParallelRead } from "./tool-batch";
import { currentPlan } from "@workspace/lukas-core/usage/goal-budget";
import {
  prepareSteps,
  executeWaves,
} from "@workspace/lukas-core/agent/step-graph";

import type { GoalLease } from "./goal-lease";
type Call = { id?: string; name: string; arguments: string };
type Options<C extends Call, R> = {
  successful?: (value: NoInfer<R>) => boolean;
  skip?: (
    call: C,
    reason: "dependency" | "expired" | "review_limit" | "authority",
  ) => Promise<NoInfer<R>>;
  budgetedReader?: (call: C) => boolean;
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
  if (!personalPlan() && process.env.LUKAS_SUBAGENT_RESERVE_MICROUSD !== undefined)
    return withDelegationHolds(repairSize, work);
  return work((_i, invoke) => invoke());
}

/** Only trusted, built-in profiles with an entirely audited tool list can
 * overlap. Database-defined helpers, nested discovery and shell-capable roles
 * remain barriers even if they call themselves reviewers. */
export async function runTeamBatch<C extends Call, R>(
  calls: C[],
  execute: (c: C, lease?: GoalLease) => Promise<R>,
  opts: Options<C, R> = {},
): Promise<R[]> {
  if (
    // Plan-only children inherit the same transport and cannot spend API funds.
    personalPlan() || process.env.LUKAS_SUBAGENT_RESERVE_MICROUSD === undefined ||
    !calls.some(helperCount)
  )
    return schedule(calls, execute, opts);
  opts.signal?.throwIfAborted();
  const { SUBAGENTS } = await import("./subagent-profiles");
  return budgetedBatch(calls, execute, opts, SUBAGENTS);
}

async function schedule<C extends Call, R>(
  calls: C[],
  execute: (call: C, lease?: GoalLease) => Promise<R>,
  opts: Options<C, R>,
) {
  const goal = currentPlan();
  if (!goal || !calls.length) return runToolBatch(calls, execute, opts);
  const mode = process.env.LUKAS_EXECUTION_PLAN ?? "observe";
  if (mode === "off") return runToolBatch(calls, execute, opts);
  if (mode !== "active" && mode !== "observe")
    throw Error("Invalid reviewed execution setting.");
  const { versionedRead, withGoalLeases } = await import("./goal-lease");
  const steps = prepareSteps(
    calls,
    (c) =>
      isParallelRead(c.name) || versionedRead(c) || !!opts.budgetedReader?.(c),
    mode === "observe",
  );
  const { recordExecutionPlan } = await import("./work-progress");
  if (mode === "observe") {
    await recordExecutionPlan(calls, steps);
    return runToolBatch(calls, execute, opts);
  }
  if (!goal.revision || !opts.successful || !opts.skip)
    throw Error("Reviewed execution requires a validated parent and journal.");
  return withGoalLeases<C, R>(
    goal,
    calls,
    steps,
    opts,
    execute,
    async (batch) => {
      if (!(await recordExecutionPlan(calls, steps, batch.stamp)))
        throw Error("Missing execution journal.");
      return executeWaves<R>(steps, {
        concurrency: Number(
          opts.concurrency ?? process.env.LUKAS_TOOL_CONCURRENCY ?? 2,
        ),
        signal: opts.signal,
        stopped: opts.stopped,
        successful: opts.successful!,
        afterReads: batch.afterReads,
        skip: (step, reason) => opts.skip!(calls[step.index]!, reason),
        execute: async (step) => {
          const c = calls[step.index]!;
          if (helperCount(c) && !opts.budgetedReader?.(c))
            return opts.skip!(c, "authority");
          if (step.kind === "review" && !batch.takeReview())
            return opts.skip!(c, "review_limit");
          return batch.issue(step);
        },
      });
    },
  );
}

export async function budgetedBatch<C extends Call, R>(
  calls: C[],
  execute: (c: C, lease?: GoalLease) => Promise<R>,
  opts: Options<C, R>,
  profiles: Profiles,
): Promise<R[]> {
  const members = calls.filter(helperCount);
  if (!members.length) return schedule(calls, execute, opts);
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
    schedule(
      calls,
      (c, lease) => {
        const plan = indices.get(c);
        if (!plan) return execute(c, lease);
        if (plan.count === 1)
          return within(plan.first, () => execute(c, lease));
        return repairs.run(
          (i, invoke) => {
            if (!Number.isInteger(i) || i < 0 || i >= plan.count)
              throw Error(localizedCopy.budgetedBatchInvalidRepairPhase);
            return within(plan.first + i, invoke);
          },
          () => execute(c, lease),
        );
      },
      { ...opts, budgetedReader },
    ),
  );
}
