// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { toolArguments } from "./strict-json.ts";
import { reviewComplete } from "./review-verdict.ts";

type Role = "solver" | "critic" | "independent";
type Task = {
  readonly taskClass: string;
  readonly revision: string;
  readonly route: string;
  readonly task: string;
  readonly facts: readonly Readonly<{ ref: string; value: string }>[];
  readonly limitMicros: number;
  readonly maximumMicros: number;
};
type Recording = {
  request: string;
  route: string;
  costMicros: number | null;
  finishReason: string | null;
  text: string;
};
type Advice = Readonly<{ option: string; refs: readonly string[] }>;
type Graded = Readonly<{ decision: Advice; score: number }>;
type Status =
  "valid" | "invalid" | "missing" | "unpriced" | "budget" | "mismatch";
type TrialArm = {
  mode: "single" | "critic" | "independent";
  status: Status;
  costMicros: number | null;
  decision?: Advice;
  score?: number;
};
const key = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(value);
const amount = (n: unknown): n is number =>
  Number.isSafeInteger(n) && Number(n) > 0;
function validateTask(task: Task) {
  if (
    !key(task.taskClass) ||
    !key(task.revision) ||
    !key(task.route) ||
    !amount(task.limitMicros) ||
    !amount(task.maximumMicros) ||
    task.maximumMicros > task.limitMicros ||
    typeof task.task !== "string" ||
    !task.task.trim() ||
    task.task.length > 12000 ||
    !task.facts.length ||
    task.facts.length > 64 ||
    new Set(task.facts.map((f) => f.ref)).size !== task.facts.length ||
    task.facts.some(
      (f) =>
        !key(f.ref) ||
        typeof f.value !== "string" ||
        !f.value.trim() ||
        f.value.length > 2000,
    )
  )
    throw Error("Invalid trial input.");
}

/** Build only the information the role is allowed to see. Independent
 * proposals receive identical contexts and never the other proposal. */
export function opinionRequest(task: Task, role: Role, draft?: string) {
  validateTask(task);
  if (
    !["solver", "critic", "independent"].includes(role) ||
    (role === "critic" ? !draft || draft.length > 4096 : draft !== undefined)
  )
    throw Error("Invalid trial role or draft");
  const context = JSON.stringify({
    taskClass: task.taskClass,
    revision: task.revision,
    task: task.task,
    facts: task.facts.map(({ ref, value }) => ({ ref, value })),
  });
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        "advice.v1",
        role,
        context,
        draft,
        task.route,
        task.limitMicros,
        task.maximumMicros,
      ]),
    )
    .digest("hex");
  return Object.freeze({
    fingerprint,
    context,
    draft,
    tools: Object.freeze([]),
    maxMicros: task.maximumMicros,
  });
}

function assess(
  text: string,
  refs: Set<string>,
  verify: (value: Advice) => number | undefined,
): Graded | undefined {
  if (typeof text !== "string" || !text.trim() || text.length > 4096) return;
  const data = toolArguments(text);
  if (
    !data ||
    Object.keys(data).length !== 2 ||
    !key(data.option) ||
    !Array.isArray(data.refs) ||
    !data.refs.length ||
    data.refs.length > refs.size ||
    new Set(data.refs).size !== data.refs.length ||
    data.refs.some((id) => !key(id) || !refs.has(id))
  )
    return;
  const decision = Object.freeze({
    option: data.option,
    refs: Object.freeze([...data.refs] as string[]),
  });
  const score = verify(decision);
  if (
    typeof score !== "number" ||
    !Number.isFinite(score) ||
    score < 0 ||
    score > 1
  )
    return;
  return Object.freeze({ decision, score });
}

/** Offline counterfactual only. No transport, tool dispatcher, approvals,
 * credentials, skill storage or route promotion are reachable from here.
 * Never aggregate these counterfactual costs as an actual invoice. */
export function replayOpinions(
  task: Task,
  recordings: Partial<Record<Role, Recording>>,
  verify: (decision: Advice) => number | undefined,
) {
  if (process.env.LUKAS_ADVICE_REPLAY !== "offline")
    return { status: "disabled" as const };
  const source = structuredClone(task);
  const inputs = structuredClone(recordings);
  validateTask(source);
  const refs = new Set(source.facts.map((f) => f.ref));
  const arm = (
    mode: TrialArm["mode"],
    role: Role,
    previous?: TrialArm,
  ): TrialArm => {
    const spent = previous?.costMicros ?? 0;
    const retain = (status: Status, costMicros: number | null): TrialArm => ({
      mode,
      status,
      costMicros,
      ...(previous?.decision
        ? { decision: previous.decision, score: previous.score }
        : {}),
    });
    if (
      previous &&
      ["mismatch", "unpriced", "missing"].includes(previous.status)
    )
      return retain(previous.status, previous.costMicros);
    if (source.maximumMicros > source.limitMicros - spent)
      return retain("budget", spent);
    const record = inputs[role];
    if (!record) return retain("missing", null);
    const draft = role === "critic" ? inputs.solver?.text : undefined;
    if (role === "critic" && (!draft || draft.length > 4096))
      return retain("invalid", spent);
    if (
      record.route !== source.route ||
      record.request !== opinionRequest(source, role, draft).fingerprint
    )
      return retain("mismatch", null);
    if (!amount(record.costMicros) || record.costMicros > source.maximumMicros)
      return retain("unpriced", null);
    const total = spent + record.costMicros;
    const candidate =
      typeof record.finishReason === "string" &&
      reviewComplete(record.finishReason)
        ? assess(record.text, refs, verify)
        : undefined;
    if (!candidate) return retain("invalid", total);
    // Strict improvement over the single solver. A critic's own score,
    // a majority or a longer answer can never break a tie.
    if (previous?.score !== undefined && candidate.score <= previous.score)
      return retain("valid", total);
    return { mode, status: "valid", costMicros: total, ...candidate };
  };
  const single = arm("single", "solver");
  const arms = [
    single,
    arm("critic", "critic", single),
    arm("independent", "independent", single),
  ];
  return { status: "replayed" as const, activate: false as const, arms };
}
