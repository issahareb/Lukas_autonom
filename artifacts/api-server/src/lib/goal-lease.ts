// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import {
  currentPlan,
  type PlannedGoal,
} from "@workspace/lukas-core/usage/goal-budget";
import { toolArguments } from "@workspace/lukas-core/agent/strict-json";
import type {
  Operation,
  PlanStep,
} from "@workspace/lukas-core/agent/step-graph";
import { emergencyStopActive as emergencyStop } from "./emergency-stop-state";
import { probeWorkLease, refreshKnowledgeRead } from "./work-progress";
import { inspectGoal } from "./goal-approval";

type RecordVersion = { id: number; version: string };
type Knowledge = RecordVersion & {
  titel: string;
  bereich: string;
  oeffentlich: boolean;
  inhalt: string;
};
export type GoalLease = Readonly<{
  signal: AbortSignal;
  readOnly: boolean;
  check: () => Promise<void>;
  readKnowledge: (id: number) => Promise<Knowledge>;
}>;
type Source = {
  version: string;
  leaseId: string;
  index: number;
  expires: number;
  refreshed: boolean;
};
type State = {
  reviewed: boolean;
  sources: Map<number, Source>;
  running: boolean;
  invalid: boolean;
};
// The key is the server-created lifetime of withinPlan, never a model ID.
const parents = new WeakMap<PlannedGoal, State>();

function documentId(call: Operation) {
  if (call.name !== "firmenwissen_lesen") return;
  const id = toolArguments(call.arguments)?.id;
  if (
    typeof id === "number" &&
    Number.isSafeInteger(id) &&
    id > 0 &&
    id <= 2147483647
  )
    return id;
  return undefined;
}

export function versionedRead(call: Operation) {
  return documentId(call) !== undefined;
}

async function changed(sources: Map<number, Source>) {
  if (!sources.size) return [];
  const ids = [...sources.keys()];
  const rows = await pool.query<RecordVersion>(
    "SELECT id,xmin::text AS version FROM lukas_firmenwissen WHERE id=ANY($1::int[])",
    [ids],
  );
  const current = new Map(rows.rows.map((r) => [r.id, r.version]));
  return ids.filter((id) => {
    const ref = sources.get(id)!;
    return current.get(id) !== ref.version || ref.expires <= performance.now();
  });
}

export async function withGoalLeases<C extends Operation, R>(
  parent: PlannedGoal,
  calls: C[],
  steps: readonly PlanStep[],
  opts: { signal?: AbortSignal; stopped?: () => boolean },
  run: (call: C, lease: GoalLease) => Promise<R>,
  work: (batch: {
    stamp: { leaseId: string; revision: string };
    issue: (step: PlanStep) => Promise<R>;
    takeReview: () => boolean;
    afterReads: (
      invalidate: (index: number, result: R) => void,
    ) => Promise<void>;
  }) => Promise<R[]>,
) {
  if (!parent.revision || currentPlan() !== parent)
    throw Error("Missing parent revision.");
  const state: State = parents.get(parent) ?? {
    reviewed: false,
    sources: new Map(),
    running: false,
    invalid: false,
  };
  if (state.running || state.invalid) throw Error("Parent lease unavailable.");
  state.running = true;
  parents.set(parent, state);
  const stamp = { leaseId: randomUUID(), revision: parent.revision };
  const cancel = new AbortController();
  const stopped = () => {
    opts.signal?.throwIfAborted();
    cancel.signal.throwIfAborted();
    if (emergencyStop() || opts.stopped?.())
      throw new DOMException("Execution stopped", "AbortError");
    if (currentPlan() !== parent) throw Error("Parent lease revoked.");
  };
  const authorized = async () => {
    stopped();
    await probeWorkLease(parent.contractId);
    if ((await inspectGoal(parent))?.revision !== stamp.revision)
      throw Error("Parent approval or revision changed.");
    stopped();
  };
  const requireCurrent = async () => {
    if ((await changed(state.sources)).length)
      throw Error("Source revision changed. Replan before writing.");
  };
  const issue = async (step: PlanStep, refresh = false) => {
    const call = calls[step.index]!;
    const reader = step.kind !== "writer";
    const controller = new AbortController();
    const signals = [controller.signal, cancel.signal];
    if (opts.signal) signals.push(opts.signal);
    if (reader) signals.push(AbortSignal.timeout(step.maxAgeMs));
    const signal = AbortSignal.any(signals);
    const check = async () => {
      signal.throwIfAborted();
      if (!reader) await requireCurrent();
      await authorized();
      signal.throwIfAborted();
    };
    const readKnowledge = async (id: number) => {
      if (!reader || documentId(call) !== id) throw Error("Wrong scoped read.");
      await check();
      const {
        rows: [row],
      } = await pool.query<Knowledge>(
        "SELECT id,titel,bereich,oeffentlich,inhalt,xmin::text AS version FROM lukas_firmenwissen WHERE id=$1",
        [id],
      );
      signal.throwIfAborted();
      if (!row) throw Error("Source revision withdrawn.");
      const previous = state.sources.get(id);
      // A newer batch must not silently overwrite the version on which an
      // earlier proposal depended.
      if (previous && !refresh && previous.version !== row.version)
        throw Error("Source revision changed.");
      state.sources.set(id, {
        version: row.version,
        index: step.index,
        leaseId: stamp.leaseId,
        expires: performance.now() + step.maxAgeMs,
        refreshed: refresh || !!previous?.refreshed,
      });
      return row;
    };
    try {
      await check();
      const result = await run(
        call,
        Object.freeze({ signal, readOnly: reader, check, readKnowledge }),
      );
      if (reader) await check();
      return result;
    } catch (error) {
      cancel.abort(error);
      throw error;
    } finally {
      controller.abort();
    }
  };
  const afterReads = async (invalidate: (index: number, result: R) => void) => {
    await authorized();
    const stale = await changed(state.sources);
    for (const id of stale) {
      const entry = state.sources.get(id)!;
      if (entry.leaseId !== stamp.leaseId || entry.refreshed)
        throw Error("Source revision changed again. Replan required.");
      const call = calls[entry.index]!;
      if (!call.id || documentId(call) !== id)
        throw Error("Source lease mismatch.");
      await refreshKnowledgeRead(call.id, stamp.leaseId);
      const refreshed = await issue(steps[entry.index]!, true);
      invalidate(entry.index, refreshed);
    }
    await requireCurrent();
    stopped();
  };
  try {
    await authorized();
    await requireCurrent();
    return await work({
      stamp,
      issue,
      takeReview() {
        if (state.reviewed) return false;
        state.reviewed = true;
        return true;
      },
      afterReads,
    });
  } catch (error) {
    state.invalid = true;
    throw error;
  } finally {
    state.running = false;
    cancel.abort();
  }
}
