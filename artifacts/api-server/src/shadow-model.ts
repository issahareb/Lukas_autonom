// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// No desktop observations, memory, files, tools or conversational history.
import { parseStrictJson } from "@workspace/lukas-core/agent/strict-json";
import { classifyOutboundData } from "../../../lib/lukas-core/src/agent/outbound-data.mjs";
const apps = new Set([
  "calc",
  "notepad",
  "mspaint",
  "word",
  "excel",
  "powerpoint",
  "firefox",
  "chrome",
  "edge",
  "explorer",
]);
export function checkPlan(raw: string) {
  const o = parseStrictJson(
    raw
      .trim()
      .replace(/^\x60{3}(?:json)?\s*/i, "")
      .replace(/\s*\x60{3}$/, ""),
  ) as Record<string, unknown>;
  if (!o || typeof o !== "object" || Object.keys(o).length !== 1) throw Error();
  if (
    typeof o.text === "string" &&
    o.text.trim() &&
    o.text.length <= 8000 &&
    !o.text.includes("\0") &&
    classifyOutboundData(o.text) === "ordinary"
  )
    return { text: o.text };
  if (
    Array.isArray(o.apps) &&
    o.apps.length >= 1 &&
    o.apps.length <= 3 &&
    o.apps.every((x) => typeof x === "string" && apps.has(x)) &&
    new Set(o.apps).size === o.apps.length
  )
    return { apps: o.apps };
  if (o.unsupported === true) return { unsupported: true };
  throw Error();
}
async function permitted() {
  const { loadEmergencyStop } = await import("./lib/emergency-stop");
  const { autoStartBlocked } = await import("./lib/emergency-stop-state");
  if ((await loadEmergencyStop()).aktiv || autoStartBlocked()) throw Error();
}
export async function desktopPlan(cmd: string, signal: AbortSignal) {
  const { callLukasModel } = await import("./lib/ai/model-client");
  const { directRoute } = await import("./lib/ai/model-router");
  const { checkDailyBudget } = await import("./lib/daily-budget");
  if (!(await checkDailyBudget()).weiter) throw Error();
  await permitted();
  const route = directRoute("fast");
  const answer = await callLukasModel({
    route,
    quelle: "sprache",
    allowFallback: false,
    tools: [],
    maxTokens: 1600,
    signal,
    messages: [
      {
        role: "system",
        content:
          'Return only one JSON object. You have no tools. For a writing request create the actual complete original text in the language requested, as {"text":"..."} for a new plain text document in Notepad. Omit preambles and markdown fences. For an explicit request only to open applications return {"apps":["calc"]} with up to 3 of calc,notepad,mspaint,word,excel,powerpoint,firefox,chrome,edge,explorer. Do not invent actions, paths, links or parameters. For negation, ambiguity or any other task including installation, web actions, messages and downloads return {"unsupported":true}. Never report that something happened.',
      },
      { role: "user", content: cmd },
    ],
  });
  if (answer.toolCalls?.length || answer.finishReason === "length")
    throw Error();
  signal.throwIfAborted();
  await permitted();
  return checkPlan(answer.content);
}
