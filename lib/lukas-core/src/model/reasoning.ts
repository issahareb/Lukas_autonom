// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * How deeply a model thinks. Every model accepts different levels and rejects the others with an
 * error, so the levels come from the provider's own model list wherever it publishes them. Only
 * OpenAI and Google publish none per level: there the model name decides.
 */
import type { LukasProvider, ModelProfile, ModelRoute } from "./model-router";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
export type ReasoningLevels = { efforts: Effort[]; /** Claude: thinking runs as "adaptive". */ adaptive?: boolean };

export function isEffort(value: unknown): value is Effort {
  return typeof value === "string" && (EFFORTS as readonly string[]).includes(value);
}

const upTo = (last: Effort, first: Effort = "low"): Effort[] => EFFORTS.slice(EFFORTS.indexOf(first), EFFORTS.indexOf(last) + 1);

function byName(provider: LukasProvider, model: string): Effort[] {
  const name = model.toLowerCase();
  if (provider === "openai") {
    if (/^o[134](?:-mini)?(?:-\d|$)/.test(name) && !name.startsWith("o1-mini")) return upTo("high");
    const version = /^gpt-(\d+)(?:\.(\d+))?(?:-|$)/.exec(name);
    if (!version || /chat|audio|image|realtime|search|cyber/.test(name)) return [];
    const [major, minor] = [Number(version[1]), Number(version[2] ?? 0)];
    if (major < 5) return [];
    if (major > 5 || minor >= 6) return upTo("max");
    const pro = /-pro(?:-|$)/.test(name);
    if (minor >= 2) return upTo("xhigh", pro ? "medium" : "low");
    if (pro) return ["high"];
    return upTo(name.includes("codex-max") ? "xhigh" : "high");
  }
  if (provider === "google") {
    if (!/^gemini-/.test(name) || /image|banana|omni|live|tts/.test(name) || /^gemini-[12]\.0/.test(name) || /^gemini-1/.test(name)) return [];
    return upTo(/^gemini-(?:helium|4-(?:neon|hydrogen))/.test(name) ? "xhigh" : "high");
  }
  return [];
}

let published = new Map<string, ReasoningLevels>();
/** Replaces what is known about one provider. An empty list keeps the last known state. */
export function setReasoningLevels(provider: LukasProvider, entries: Array<[string, ReasoningLevels]>): void {
  if (!entries.length) return;
  const next = new Map([...published].filter(([spec]) => !spec.startsWith(provider + ":")));
  for (const [model, levels] of entries) next.set(`${provider}:${model}`, levels);
  published = next;
}

export function reasoningLevels(route: Pick<ModelRoute, "provider" | "model">): ReasoningLevels {
  return published.get(`${route.provider}:${route.model}`) ?? { efforts: byName(route.provider, route.model) };
}

/** Anthropic: GET /v1/models reports each level under capabilities. */
export function levelsFromAnthropic(capabilities: any): ReasoningLevels {
  const effort = capabilities?.effort;
  return {
    efforts: effort?.supported ? EFFORTS.filter(level => effort[level]?.supported === true) : [],
    adaptive: capabilities?.thinking?.types?.adaptive?.supported === true,
  };
}

/** OpenRouter: null means every level is accepted, a missing list means there is nothing to choose. */
export function levelsFromOpenRouter(reasoning: any): ReasoningLevels {
  if (!reasoning || !("supported_efforts" in reasoning)) return { efforts: [] };
  const listed = reasoning.supported_efforts;
  if (listed === null) return { efforts: [...EFFORTS] };
  return { efforts: Array.isArray(listed) ? EFFORTS.filter(level => listed.includes(level)) : [] };
}

/** The wanted level, or the closest one below it that the model accepts. */
export function fitEffort(wanted: string | undefined, available: readonly Effort[]): Effort | undefined {
  if (!isEffort(wanted) || !available.length) return undefined;
  const index = EFFORTS.indexOf(wanted);
  return [...available].reverse().find(level => EFFORTS.indexOf(level) <= index) ?? available[0];
}

const BY_TASK: Record<ModelProfile, Effort> = {
  fast: "low", general: "medium", vision: "medium", long_context: "medium", reasoning: "high", code: "high",
};
/** Automatic: the task decides, and repeated failures raise it. */
export function effortForTask(profile: ModelProfile, failedRounds = 0): Effort {
  return failedRounds >= 2 ? "high" : BY_TASK[profile];
}
