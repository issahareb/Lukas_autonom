// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// https://docs.grok.com/developers/pricing (standard text, no hosted tools).
// Reserve the full combined context at the higher long-context output rate.
// max_output_tokens alone does not bound hidden reasoning or function calls.
export const modelId = "grok-4.7";
export const context = 500_000;
export const ceilingMicroUsd = context * 12;
export const ticksPerMicroUsd = 10_000;

export function verifyUsage(data, model) {
  const u = data?.usage;
  const ticks =
    u?.cost_in_usd_ticks ??
    (u?.cost_in_nano_usd == null ? undefined : u.cost_in_nano_usd * 10);
  if (
    data?.model !== model ||
    !u ||
    !Array.isArray(data.output) ||
    ![ticks, u.input_tokens, u.output_tokens, u.total_tokens].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    !u.input_tokens ||
    !ticks ||
    ticks > ceilingMicroUsd * ticksPerMicroUsd ||
    u.total_tokens < u.input_tokens + u.output_tokens ||
    u.total_tokens > context ||
    u.num_server_side_tools_used > 0
  )
    throw Error("Invalid model, metering or cost receipt");
  return ticks;
}

// Retain opaque reasoning items only for the current arm and tool call.
// Never include response output or reasoning in the cost ledger.
export function toResponses(body, history) {
  const input = [];
  for (const m of body.messages) {
    if (m.role === "tool")
      input.push({
        type: "function_call_output",
        call_id: m.tool_call_id,
        output: m.content,
      });
    else if (m.role === "assistant" && m.tool_calls?.length) {
      const prior = history.get(m.tool_calls[0].id);
      if (!prior) throw Error("Missing tool origin");
      input.push(...prior);
    } else input.push({ role: m.role, content: m.content });
  }
  return {
    model: body.model,
    input,
    store: false,
    reasoning: { effort: "low" },
    max_output_tokens: body.max_tokens,
    tools: (body.tools ?? []).map((t) => ({ type: "function", ...t.function })),
  };
}

export function asCompletion(data, history) {
  if (data.status !== "completed") throw Error("Incomplete provider response");
  const calls = data.output
    .filter((o) => o.type === "function_call")
    .map((o) => {
      if (
        !o.call_id ||
        !o.name ||
        typeof o.arguments !== "string" ||
        (o.status && o.status !== "completed")
      )
        throw Error("Incomplete tool request");
      return {
        id: o.call_id,
        type: "function",
        function: { name: o.name, arguments: o.arguments },
      };
    });
  if (calls.length) history.set(calls[0].id, data.output);
  const content = data.output
    .filter((o) => o.type === "message")
    .flatMap((o) => o.content)
    .filter((o) => o.type === "output_text")
    .map((o) => o.text)
    .join("");
  const message = {
    role: "assistant",
    content,
    ...(calls.length ? { tool_calls: calls } : {}),
  };
  const u = data.usage;
  return {
    id: data.id,
    model: data.model,
    choices: [{ message, finish_reason: calls.length ? "tool_calls" : "stop" }],
    usage: {
      prompt_tokens: u.input_tokens,
      completion_tokens: u.total_tokens - u.input_tokens,
      total_tokens: u.total_tokens,
    },
  };
}
