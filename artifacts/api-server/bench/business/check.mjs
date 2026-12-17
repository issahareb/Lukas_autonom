// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {
  modelId,
  verifyUsage,
  asCompletion,
  toResponses,
} from "./responses.mjs";
const usage = {
  input_tokens: 32,
  output_tokens: 9,
  total_tokens: 151,
  cost_in_usd_ticks: 123456,
};
const data = {
  model: modelId,
  status: "completed",
  usage,
  output: [
    { type: "reasoning", encrypted_content: "opaque" },
    {
      type: "function_call",
      name: "read_records",
      arguments: "{}",
      call_id: "one",
    },
  ],
};
assert.equal(verifyUsage(data, modelId), 123456);
assert.equal(
  verifyUsage(
    {
      ...data,
      usage: { ...usage, cost_in_usd_ticks: null, cost_in_nano_usd: 3456 },
    },
    modelId,
  ),
  34560,
);
for (const patch of [
  { cost_in_usd_ticks: null },
  { cost_in_usd_ticks: -1 },
  { total_tokens: 20 },
  { total_tokens: 500001 },
  { num_server_side_tools_used: 1 },
  { cost_in_usd_ticks: 60000000001 },
]) {
  assert.throws(() =>
    verifyUsage({ ...data, usage: { ...usage, ...patch } }, modelId),
  );
}
assert.throws(() => verifyUsage(data, "different"));
const history = new Map();
assert.throws(() => asCompletion({ ...data, status: "incomplete" }, history));
const response = asCompletion(data, history);
assert.equal(response.usage.completion_tokens, 119);
const request = {
  model: modelId,
  messages: [
    response.choices[0].message,
    { role: "tool", tool_call_id: "one", content: "fixture" },
  ],
};
const payload = toResponses(request, history);
assert.equal(payload.store, false);
assert.equal(payload.input[0].type, "reasoning");
assert.equal(payload.input[2].type, "function_call_output");
assert.throws(() => toResponses(request, new Map()));
console.log(
  "PASS receipts, reasoning, history isolation and incomplete responses",
);
