// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { modelModelRouterMessages as localizedCopy } from "../locales/de.ts";
import { logger } from "../logger";
import { inferenceMode, EUROPE_API, loopbackEndpoint } from "./inference-mode";
import { modelChoiceNow } from "./model-selection";
import { onlyTextModel } from "./media";
import { reviewedRoutine } from "./routine-routing";
import { preferred } from "./reviewed-routing";
import { autoChoiceNow, tier } from "./auto-selection";
import { taskDemand, type TaskDemand } from "./task-demand";
import { fastServerRoutes } from "./fast-servers";
import { checkRoute } from "./route-policy";

export type LukasProvider = "openai" | "anthropic" | "google" | "local";
export type ModelProfile = "fast" | "general" | "reasoning" | "code" | "vision" | "long_context";
export type ModelRoute = {
  provider: LukasProvider; model: string; profile: ModelProfile; reason: string;
  /** Address of one of the operator's own servers (fast-servers.ts). Missing: the usual address of the provider. */
  base?: string;
  /** Context window published by that server, in tokens. */
  context?: number;
  /** Who answers if this route does not: the next own server, then the model that would have answered without one. */
  backup?: ModelRoute[];
  /** Cloud ranked and admitted this complete set for one request. */
  exactBackups?: boolean;
  reviewedText?: boolean;
};
export type RouteInput = {
  userText: string;
  hasAttachments?: boolean;
  attachmentKinds?: string[];
  usedTools?: string[];
  iteration?: number;
  /** Order for short continuations, without additional classification call. */
  previousUserText?: string;
  /** The model at this level is stuck: take the next larger one (ModelSteps in escalation.ts). */
  stuck?: boolean;
  /** A writing field can inform normal routing, never premium consent. */
  formQuestion?: boolean;
  /** A person waits for a quick answer: small tasks may go to the operator's own servers. */
  quick?: { category: string; conversation?: string };
};
const PROFILES: ModelProfile[] = ["fast", "general", "reasoning", "code", "vision", "long_context"];
// Last case, as long as no model catalog is loaded (start, provider not reachable). In operation,
// auto-selection.ts is selected from the live list. Astra is not a standard, but explicitly selectable
// via LUKAS_MODEL_REASONING.
export const MODEL_DEFAULTS: Record<ModelProfile, string> = {
  fast: "openai:gpt-6-luna",
  general: "openai:gpt-6.1-terra",
  vision: "openai:gpt-6.1-terra",
  reasoning: "openai:gpt-6.2-sol",
  code: "openai:gpt-6.2-sol",
  long_context: "openai:gpt-6.2-sol",
};
function nonEmpty(...values: Array<string | undefined>): string | undefined {
  return values.find((v) => v?.trim())?.trim();
}
function parseModelSpec(spec: string, profile: ModelProfile, reason: string): ModelRoute {
  const match = /^(openai|anthropic|google|local):(.+)$/i.exec(spec.trim());
  return match
    ? { provider: match[1].toLowerCase() as LukasProvider, model: match[2].trim(), profile, reason }
    : { provider: "openai", model: spec.trim(), profile, reason };
}
export type ModelSource = "variable" | "dashboard" | "dashboard_haupt" | "variable_core" | "automatisch" | "standard";
/** Which information applies to a profile and where it comes from (see priority in model choice.ts). */
export function profileField(profile: ModelProfile): { spec: string; quelle: ModelSource } {
  const explicit = nonEmpty(process.env["LUKAS_MODEL_" + profile.toUpperCase()]);
  // LUKAS_PUBLIC_MODEL belongs solely to the public portfolio widget.
  const legacyFast = profile === "fast" ? nonEmpty(process.env.LUKAS_FAST_MODEL) : undefined;
  if (explicit ?? legacyFast) return { spec: (explicit ?? legacyFast)!, quelle: "variable" };
  const choice = modelChoiceNow();
  if (choice[profile]) return { spec: choice[profile]!, quelle: "dashboard" };
  if (choice.haupt) return { spec: choice.haupt, quelle: "dashboard_haupt" };
  const core = nonEmpty(process.env.LUKAS_CORE_MODEL);
  const inherited = core && profile !== "fast"
    ? nonEmpty(
        (profile === "code" || profile === "long_context") ? process.env.LUKAS_MODEL_REASONING : undefined,
        process.env.LUKAS_MODEL_GENERAL, core,
      ) : undefined;
  if (inherited) return { spec: inherited, quelle: "variable_core" };
  // Latest matching model from the connected provider’s live catalogue (auto-selection.ts).
  const auto = autoChoiceNow()[profile];
  if (auto) return { spec: auto, quelle: "automatisch" };
  return { spec: MODEL_DEFAULTS[profile], quelle: "standard" };
}
/** Optional output polish (voice) */
export function voiceField(): { spec: string; quelle: ModelSource } {
  const explicit = nonEmpty(process.env.LUKAS_MODEL_VOICE);
  if (explicit) return { spec: explicit, quelle: "variable" };
  const choice = modelChoiceNow();
  if (choice.voice) return { spec: choice.voice, quelle: "dashboard" };
  return profileField("fast");
}
function configured(profile: ModelProfile, reason: string): ModelRoute {
  return parseModelSpec(profileField(profile).spec, profile, reason);
}
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
/** Own OpenAI-compatible endpoint; without own endpoint, but with OpenRouter key: OpenRouter. */
export function localBaseUrl(): string | undefined {
  const mode = inferenceMode();
  if (mode === "invalid") return undefined;
  if (mode === "europe") return nonEmpty(process.env.OPENROUTER_API_KEY) ? EUROPE_API : undefined;
  const base = nonEmpty(process.env.LUKAS_LOCAL_BASE_URL);
  if (mode === "local") return base && loopbackEndpoint(base) ? base : undefined;
  return base ?? (nonEmpty(process.env.OPENROUTER_API_KEY) ? OPENROUTER_BASE_URL : undefined);
}
/** Only the canonical HTTPS API can inherit the shared OpenRouter credential. */
export function isOpenRouterApi(base: string | undefined): boolean {
  const api = base?.replace(/\/+$/, "");
  return api === OPENROUTER_BASE_URL || api === EUROPE_API;
}
export function localApiKey(): string | undefined {
  if (!localBaseUrl()) return undefined;
  if (inferenceMode() === "europe") return nonEmpty(process.env.OPENROUTER_API_KEY);
  return nonEmpty(process.env.LUKAS_LOCAL_API_KEY) ??
    (isOpenRouterApi(localBaseUrl()) ? nonEmpty(process.env.OPENROUTER_API_KEY) : undefined);
}
export function providerAvailable(provider: LukasProvider): boolean {
  const mode = inferenceMode();
  if (mode === "invalid") return false;
  if (mode === "europe" || mode === "local") return provider === "local" && !!localBaseUrl();
  if (provider === "openai") return true;
  if (provider === "anthropic") return Boolean(nonEmpty(process.env.ANTHROPIC_API_KEY));
  if (provider === "local") return Boolean(localBaseUrl());
  return Boolean(nonEmpty(process.env.GEMINI_API_KEY, process.env.GOOGLE_GENERATIVE_AI_API_KEY, process.env.GOOGLE_API_KEY));
}
/** Cheap paths do not automatically escalate to Core/Astra. */
export function fallbackRoutes(route: ModelRoute): ModelRoute[] {
  // An own server is an extra in front of the usual model, not a decision against its provider.
  if (route.exactBackups) return route.backup ?? [];
  if (route.backup) return [...route.backup, ...route.backup.filter((r) => !r.base).flatMap(fallbackRoutes)];
  const cheap = ["fast", "general", "vision"].includes(route.profile);
  const explicit = nonEmpty(process.env["LUKAS_MODEL_FALLBACK_" + route.profile.toUpperCase()]);
  // A main model selected in the dashboard is the first replacement: who does not use OpenAI, should
  // not land on OpenAI when it fails.
  const main = modelChoiceNow().haupt;
  const specs = explicit ? [explicit] : [
    ...(main ? [main] : []),
    ...(cheap ? [] : [nonEmpty(process.env.LUKAS_CORE_MODEL)].filter((s): s is string => Boolean(s))),
    cheap ? "openai:gpt-4.1-mini" : "openai:gpt-4.1",
  ];
  const seen = new Set([route.provider + ":" + route.model]);
  return specs.map((spec) => parseModelSpec(spec, route.profile, localizedCopy.filterFallbackRoutesReplacement + route.provider + ":" + route.model))
    .filter((r) => {
      const key = r.provider + ":" + r.model;
      if (r.provider !== route.provider && process.env.LUKAS_CROSS_PROVIDER !== "true") return false;
      if (seen.has(key) || !providerAvailable(r.provider)) return false;
      seen.add(key);
      return true;
    });
}
function resolve(route: ModelRoute): ModelRoute {
  return providerAvailable(route.provider) ? route : fallbackRoutes(route)[0] ?? route;
}
import { CONTINUATION, isCheckFollowup } from "../agent/follow-up";
export { isCheckFollowup };
/** Share continuation handling between model, prompt and tool routing. */
export function isTaskContinuation(userText: string): boolean { return CONTINUATION.test(userText.trim()); }
export function activeRoutingTask(userText: string, previousUserText?: string): string {
  if (isCheckFollowup(userText) && previousUserText) {
    return userText+"\nRead-only follow-up. Previous task for context only:\n"+previousUserText;
  }
  return isTaskContinuation(userText) && previousUserText ? previousUserText : userText;
}
/** Find last substantive order before the current message, even after several "continue". */
export function previousRoutingTask(
  history: Array<{ role: string; content?: unknown }>, currentText: string,
): string | undefined {
  const users = history.filter((m) => m.role === "user").map((m) =>
    typeof m.content === "string" ? m.content : Array.isArray(m.content)
      ? m.content.filter((p: any) => p?.type === "text").map((p: any) => String(p.text ?? "")).join("\n") : "",
  );
  if (users.at(-1)?.trim() === currentText.trim()) users.pop();
  return users.reverse().find((text) => text.trim() && !CONTINUATION.test(text.trim()));
}
/** What the task needs, calculated before the request (task-demand.ts). */
export function demandOf(input: RouteInput): TaskDemand {
  const text = input.userText ?? "";
  return taskDemand({
    task: activeRoutingTask(text, input.previousUserText), continuation: isTaskContinuation(text),
    usedTools: input.usedTools, iteration: input.iteration, stuck: input.stuck,
  });
}
/** Could this route really answer, if an own server does not? Without a key, OpenAI could not. */
export function canTakeOver(route: ModelRoute, category: string): boolean {
  if (!providerAvailable(route.provider) || (route.provider === "openai" && !nonEmpty(process.env.AI_INTEGRATIONS_OPENAI_API_KEY))) return false;
  try { checkRoute(route, category, route.provider === "local" ? localBaseUrl() : undefined); return true; }
  catch { return false; }
}
export function routeLukasModel(input: RouteInput): ModelRoute {
  const demand = demandOf(input);
  const kinds = input.attachmentKinds ?? [];
  const visual = kinds.some((k) => /image|video|pdf|bild|dokument/i.test(k)) || (input.hasAttachments && kinds.length === 0);
  const profile: ModelProfile = visual ? "vision" : demand.profile;
  const reason: string = visual ? "Bild/Video/PDF im aktuellen Kontext"
    : localizedCopy.demandReason(demand.kind) + ` (${demand.points})`;
  let route = resolve(configured(profile, reason));
  // Browser screenshots ordinarily keep the vision route. When reasoning is
  // needed, use the larger normal model only if it can keep the image context.
  const writing = input.formQuestion && demand.browser === "routine" && input.quick?.category === "chat";
  if ((writing || (visual && demand.browser && demand.profile === "reasoning")) &&
      ["standard", "automatisch"].includes(profileField(profile).quelle)) {
    const larger = resolve(configured("reasoning", reason));
    if (larger.provider === route.provider && tier(larger.model) === "gross" &&
        (!visual || !onlyTextModel(larger)) && canTakeOver(larger, input.quick?.category ?? "chat"))
      route = { ...larger, profile: visual ? "vision" : "reasoning" };
  }
  if (process.env.LUKAS_REVIEWED_ROUTES && !visual && !input.stuck && !route.base && !route.backup &&
      ["automatisch","standard"].includes(profileField(profile).quelle) &&
      !nonEmpty(process.env["LUKAS_MODEL_FALLBACK_" + profile.toUpperCase()]) &&
      !modelChoiceNow().haupt && !nonEmpty(process.env.LUKAS_CORE_MODEL)) {
    const choices = [route,...fallbackRoutes(route)];
    const ranked = preferred(choices,demand.kind,(a,b)=>tier(a)===tier(b) && tier(a)!=="mittel");
    if (ranked !== choices) {
      // Preserve the usual primary as the first recovery option without
      // recursively reintroducing the new primary through its fallbacks.
      route = {...ranked[0]!, reason:reason+" (reviewed)", backup:ranked.slice(1).map(r=>({...r,backup:[]}))};
    }
  }
  // Opt-in first-turn writing only. Preserve manual routing and bypass the
  // shortcut for tool continuations, actions, attachments and escalation.
  if(process.env.LUKAS_ROUTINE_REVIEWS && profile==="general" && demand.kind==="text" &&
      input.quick?.category==="chat" && !input.stuck && !input.hasAttachments && !kinds.length &&
      !input.usedTools?.length && (input.iteration??0)<=1 && !isTaskContinuation(input.userText) &&
      !route.base && !route.backup && !modelChoiceNow().haupt && !nonEmpty(process.env.LUKAS_CORE_MODEL) &&
      !nonEmpty(process.env.LUKAS_MODEL_FALLBACK_GENERAL) &&
      ["automatisch","standard"].includes(profileField(profile).quelle) &&
      canTakeOver(route,input.quick.category)) {
    const local=fastServerRoutes({lookup:false,...input.quick,reason});
    route=reviewedRoutine(route,local,demand.kind)??route;
  }
  // Own servers take small tasks unless somebody set a model for exactly this slot.
  if (profile === "fast" && input.quick && !["variable", "dashboard"].includes(profileField("fast").quelle)) {
    const [first, next] = fastServerRoutes({ lookup: demand.kind !== "chat", ...input.quick, reason });
    if (first) route = { ...first, backup: [...(next ? [next] : []), ...(canTakeOver(route, input.quick.category) ? [route] : [])] };
  }
  logger.info({ provider: route.provider, model: route.model, profile, reason, level: demand.level, iteration: input.iteration ?? 0 }, "Lukas model route");
  return route;
}
/** A model somebody picked by hand. The task still sets the profile, and with it limits and tools. */
export function chosenRoute(spec: string, profile: ModelProfile): ModelRoute {
  return parseModelSpec(spec, profile, localizedCopy.chosenInChat);
}
export function routeLukasVoiceModel(): ModelRoute {
  return resolve(parseModelSpec(voiceField().spec, "fast", "optionale Ausgabepolitur"));
}
export function directRoute(profile: ModelProfile): ModelRoute {
  return resolve(configured(profile, "feste Rolle: " + profile));
}
/**
 * Only for a bounded, tool-free selection of verified facts. Keep the parent on
 * its own route, and never move evidence across providers or override a pin.
 */
export function factSelectionRoute(pinned?: ModelProfile): ModelRoute {
  const ordinary = directRoute(pinned ?? "general");
  if (pinned || !["standard", "automatisch"].includes(profileField("general").quelle)) return ordinary;
  const fast = directRoute("fast");
  if (ordinary.provider !== "openai" || fast.provider !== ordinary.provider ||
      !/^gpt-6(?:\.\d+)?-luna(?:-\d{4}-\d{2}-\d{2})?$/.test(fast.model) ||
      !/^gpt-6(?:\.\d+)?-(?:terra|sol)(?:-\d{4}-\d{2}-\d{2})?$/.test(ordinary.model) ||
      !canTakeOver(ordinary, "unteragent") || !canTakeOver(fast, "unteragent")) return ordinary;
  return fast;
}
export function modelRoutingSnapshot(): ModelRoute[] {
  return PROFILES.map((profile) => configured(profile, "konfiguriertes Profil"));
}
/** Compatibility for external users; use directRoute/callLukasModel internally. */
export function directModel(profile: ModelProfile = "general"): string {
  const route = directRoute(profile);
  if (route.provider !== "openai") throw new Error(localizedCopy.directModelDirectModelSupportsOpenAi);
  return route.model;
}

// Preserve the existing module API for consumers.
export type { ModelSource as ModellQuelle };
export { profileField as profilAngabe };
export { voiceField as stimmAngabe };
