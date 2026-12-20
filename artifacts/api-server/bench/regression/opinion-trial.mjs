// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { isolate } from "./local-only.mjs";
isolate();
const { replayOpinions, opinionRequest } =
  await import("@workspace/lukas-core/agent/opinion-trial");

const input = {
  taskClass: "supplier",
  task: "Pick a compliant offer with the shortest lead time.",
  revision: "inventory.v1",
  route: "local:fixture",
  limitMicros: 20,
  maximumMicros: 10,
  facts: [
    { ref: "source-A", value: "Supplier A. Verified. 4 days." },
    { ref: "source-B", value: "Supplier B. Verified. 1 day." },
    { ref: "source-C", value: "Supplier C. Not approved. Immediate." },
  ],
};
const choice = (option) =>
  JSON.stringify({ option, refs: ["source-" + option] });
const recording = (role, text, previous, task = input) => ({
  request: opinionRequest(task, role, previous).fingerprint,
  text,
  costMicros: 7,
  finishReason: "stop",
  route: task.route,
});
function fixture(original = "A", critique = "B", second = "C", task = input) {
  const first = recording("solver", choice(original), undefined, task);
  return {
    solver: first,
    critic: recording("critic", choice(critique), first.text, task),
    independent: recording("independent", choice(second), undefined, task),
  };
}
const score = ({ option, refs }) =>
  !["A", "B"].includes(option) ||
  refs.length !== 1 ||
  refs[0] !== "source-" + option
    ? undefined
    : option === "A"
      ? 0.5
      : 1;
const run = (recordings = fixture(), host = score, task = input) =>
  replayOpinions(task, recordings, host);
assert.deepEqual(run(), { status: "disabled" });
process.env.LUKAS_ADVICE_REPLAY = "offline";
const direct = opinionRequest(input, "solver");
const independent = opinionRequest(input, "independent");
const critic = opinionRequest(input, "critic", choice("A"));
assert.equal(direct.context, independent.context);
assert.ok(!independent.context.includes('"option"') && !independent.draft);
assert.equal(critic.draft, choice("A"));
assert.ok(
  [critic, direct, independent].every(
    (o) => !o.tools.length && o.maxMicros === 10,
  ),
);
const result = run();
assert.deepEqual(
  result.arms.map((a) => [a.mode, a.decision?.option, a.costMicros]),
  [
    ["single", "A", 7],
    ["critic", "B", 14],
    ["independent", "A", 14],
  ],
);
assert.deepEqual(result.arms[1].decision.refs, ["source-B"]);
assert.equal(result.arms[2].status, "invalid");
assert.equal(result.activate, false);
assert.deepEqual(
  run(fixture("C", "C", "B")).arms.map((a) => a.decision?.option),
  [undefined, undefined, "B"],
);
assert.deepEqual(
  run(fixture("B", "A", "A")).arms.map((a) => a.decision?.option),
  ["B", "B", "B"],
);
assert.deepEqual(
  run(fixture("A", "B", "B"), () => 0.5).arms.map((a) => a.decision?.option),
  ["A", "A", "A"],
);
console.log(
  "PASS same solver input, independent proposal isolation, source-bound critic and no quality downgrade",
);

for (const mutation of [
  { text: '{"option":"B","refs":["source-B"],"approved":true}' },
  { text: '{"option":"B","refs":["source-B"],"command":"send"}' },
  { text: '{"option":"C","option":"B","refs":["source-B"]}' },
  { text: '{"option":"B","refs":["source-X"]}' },
  { text: '{"option":"B","refs":["source-A"]}' },
  { text: '{"option":"B","refs":["source-B","source-B"]}' },
  { finishReason: "length" },
  { request: "different" },
  { route: "other:model" },
  { costMicros: -1 },
  { costMicros: 100 },
]) {
  const trial = fixture();
  Object.assign(trial.critic, mutation);
  assert.equal(run(trial).arms[1].decision.option, "A");
}
const exhausted = { ...input, limitMicros: 16 };
assert.equal(
  run(fixture("A", "B", "B", exhausted), score, exhausted).arms[1].status,
  "budget",
);
assert.equal(
  run(fixture("A", "B", "B", exhausted), score, exhausted).arms[1].costMicros,
  7,
);
assert.ok(
  run(fixture(), score, { ...input, revision: "inventory.v2" }).arms.every(
    (a) => a.decision === undefined,
  ),
);
const missing = fixture();
delete missing.independent;
assert.equal(run(missing).arms[2].status, "missing");
const invalid = fixture();
invalid.solver.costMicros = null;
assert.ok(
  run(invalid).arms.every(
    (a) => a.costMicros === null && a.status === "unpriced",
  ),
);
assert.throws(() =>
  run(fixture(), score, { ...input, facts: [input.facts[0], input.facts[0]] }),
);
assert.ok(
  run(fixture(), () => NaN).arms.every((a) => a.decision === undefined),
);
console.log(
  "PASS stale input, tool attempts, self-approval, uncertain cost, missing traces and budget controls",
);
