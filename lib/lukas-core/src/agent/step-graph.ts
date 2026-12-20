// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from "node:crypto";
import { toolArguments } from "./strict-json.ts";

export type Operation = { id?: string; name: string; arguments: string };
export type PlanStep = Readonly<{
  index: number;
  requires: readonly number[];
  kind: "read" | "writer" | "review";
  mode: "single" | "chain" | "parallel" | "targeted_review";
  lock: string;
  maxAgeMs: number;
  reason: string;
  observed: boolean;
  inputTokenEstimate: number;
}>;

function resource(call: Operation, input: Record<string, unknown>) {
  let target: unknown = input;
  if (typeof input.url === "string") {
    try {
      const url = new URL(input.url);
      url.hash = "";
      target = url.href;
    } catch {
      target = input.url;
    }
  } else if (
    call.name === "firmenwissen_lesen" &&
    typeof input.id === "number"
  ) {
    target = input.id;
  } else if (call.name.startsWith("github_")) {
    target = [input.owner, input.repo, input.path, input.ref];
  } else if (typeof input.query === "string")
    target = input.query.normalize("NFC").trim().toLowerCase();
  else if (typeof input.agent === "string") target = input.agent;
  // Resource names stay inside this invocation. The persisted plan records
  // an opaque lock number, never a guessable fingerprint.
  return createHash("sha256")
    .update(JSON.stringify([call.name, target]))
    .digest("hex");
}

export function prepareSteps<C extends Operation>(
  calls: readonly C[],
  read: (call: C) => boolean,
  observed: boolean,
) {
  if (calls.length > 128)
    throw Error("Too many operations in one reviewed batch.");
  const frontier: number[] = [];
  const occupied = new Map<string, number>(),
    resources = new Map<string, number>();
  const seen = new Set<string>();
  let barrier = -1,
    width = 0,
    reviews = 0;
  const steps = calls.map((call, index) => {
    if (!call.id || seen.has(call.id))
      throw Error("Missing or repeated operation ID.");
    seen.add(call.id);
    const input = toolArguments(call.arguments);
    const reader = !!input && read(call);
    const review =
      reader &&
      call.name === "ask_subagent" &&
      ["code_reviewer", "ideenpruefer"].includes(String(input?.agent));
    const key = reader ? resource(call, input!) : "writer";
    if (!resources.has(key)) resources.set(key, resources.size + 1);
    const prior = occupied.get(key);
    const requires: number[] = [];
    const step: PlanStep["kind"] = review
      ? "review"
      : reader
        ? "read"
        : "writer";
    if (reader && !review) {
      if (barrier >= 0) requires.push(barrier);
      if (prior !== undefined && prior > barrier) requires.push(prior);
      else width++;
      occupied.set(key, index);
      frontier.push(index);
    } else {
      if (frontier.length) requires.push(...frontier);
      else if (barrier >= 0) requires.push(barrier);
      frontier.length = 0;
      barrier = index;
      width = 0;
      if (review) reviews++;
    }
    const reason = review
      ? "Review completed work with a selected reader"
      : !reader
        ? "Run behind the single-writer barrier"
        : prior !== undefined && requires.includes(prior)
          ? "Wait for an overlapping resource"
          : requires.length
            ? "Read after the preceding barrier"
            : "Read an independent resource";
    return {
      index,
      requires: Object.freeze(requires),
      kind: step,
      width,
      reason,
      lock: reader ? "resource-" + resources.get(key) : "writer",
      maxAgeMs: reader ? 60_000 : 0,
      inputTokenEstimate: Math.max(
        1,
        Math.ceil(Buffer.byteLength(call.name + call.arguments, "utf8") / 3),
      ),
      observed,
    };
  });
  const mode: PlanStep["mode"] = reviews
    ? "targeted_review"
    : calls.length <= 1
      ? "single"
      : steps.some((s) => s.width > 1)
        ? "parallel"
        : "chain";
  return Object.freeze(
    steps.map(({ width: _, ...s }): PlanStep => Object.freeze({ ...s, mode })),
  );
}

// Validate host-produced schedules independently of model call arguments.
// Keep the original result order even when reads finish out of order.
export async function executeWaves<R>(
  steps: readonly PlanStep[],
  options: {
    concurrency: number;
    signal?: AbortSignal;
    stopped?: () => boolean;
    execute: (step: PlanStep) => Promise<R>;
    skip: (
      step: PlanStep,
      reason: "dependency" | "expired" | "review_limit",
    ) => Promise<R>;
    successful: (result: R) => boolean;
    fresh?: (step: PlanStep) => Promise<boolean>;
    /** A refreshed observation is visible. Its original consumers must be replanned. */
    afterReads?: (
      invalidate: (index: number, result: R) => void,
    ) => Promise<void>;
  },
) {
  const max = Math.min(2, Math.max(1, Math.trunc(options.concurrency) || 1));
  if (
    steps.some(
      (s, i) =>
        s.index !== i ||
        s.requires.some((k) => !Number.isInteger(k) || k < 0 || k >= i),
    )
  )
    throw Error("Invalid or cyclic operation dependencies.");
  const results = new Map<number, R>();
  const done = new Set<number>(),
    good = new Set<number>();
  const deadline = new Map<number, number>();
  let reviews = 0;
  const stop = () => {
    options.signal?.throwIfAborted();
    if (options.stopped?.())
      throw new DOMException("Execution stopped", "AbortError");
  };
  while (done.size < steps.length) {
    stop();
    const ready = steps
      .filter((s) => !done.has(s.index) && s.requires.every((i) => done.has(i)))
      .slice(0, max);
    if (!ready.length) throw Error("Unresolved dependencies.");
    const wave =
      ready[0]!.kind === "read"
        ? ready.filter((s) => s.kind === "read")
        : [ready[0]!];
    const settled = await Promise.allSettled(
      wave.map(async (step) => {
        stop();
        let reason: "dependency" | "expired" | "review_limit" | undefined;
        if (step.requires.some((i) => !good.has(i))) reason = "dependency";
        else if (
          step.requires.some(
            (i) => (deadline.get(i) ?? Infinity) <= performance.now(),
          )
        )
          reason = "expired";
        else if (step.kind === "review" && reviews++ > 0)
          reason = "review_limit";
        else if (options.fresh && !(await options.fresh(step)))
          reason = "expired";
        stop();
        const value = reason
          ? await options.skip(step, reason)
          : await options.execute(step);
        stop();
        results.set(step.index, value);
        done.add(step.index);
        if (!reason && options.successful(value)) {
          good.add(step.index);
          const expires = step.maxAgeMs
            ? performance.now() + step.maxAgeMs
            : Infinity;
          deadline.set(
            step.index,
            Math.min(
              expires,
              ...step.requires.map((k) => deadline.get(k) ?? Infinity),
            ),
          );
        }
      }),
    );
    for (const outcome of settled)
      if (outcome.status === "rejected") throw outcome.reason;
    if (wave[0]?.kind === "read" && options.afterReads) {
      stop();
      let open = true;
      try {
        await options.afterReads((index, value) => {
          if (!open || steps[index]?.kind !== "read" || !good.delete(index))
            throw Error("Only a completed independent read can be replaced.");
          results.set(index, value);
        });
      } finally {
        open = false;
      }
      stop();
    }
  }
  return steps.map((s) => results.get(s.index)!);
}
