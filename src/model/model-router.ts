// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { modelModelRouterMessages as localizedCopy } from "../locales/de.js";
import { logger } from "../logger.js";
import { inferenceMode, EUROPE_API, loopbackEndpoint } from "./inference-mode.js";
import { modelChoiceNow } from "./model-selection.js";
import { autoChoiceNow } from "./auto-selection.js";

export type LukasProvider = "openai" | "anthropic" | "google" | "local";
export type ModelProfile = "fast" | "general" | "reasoning" | "code" | "vision" | "long_context";
export type ModelRoute = { provider: LukasProvider; model: string; profile: ModelProfile; reason: string };
export type RouteInput = {
  userText: string;
  hasAttachments?: boolean;
  attachmentKinds?: string[];
  usedTools?: string[];
  iteration?: number;
  /** Order for short continuations, without additional classification call. */
  previousUserText?: string;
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
const TECH = /\b(typescript|javascript|python|react|npm|pnpm|github|repository|docker|stacktrace|nginx|caddy|systemd|ssh|sql|commit|pull request|merge|refactor|regex|json|yaml|bash|shell|cli|migration|cron|async|await|webpack|vite|eslint|tsc|code|api|endpoint|bug|fehler|build|deploy|server|vps|funktion|klasse|datei|branch|repo|git|node|test|tests|skript|script|logik|spalte|tabelle|container|job)\b/i;
const CODE_ACTION = /\b(schreib|schreibe|baue?|bauen|implementier|programmier|debugg?e?|fix|behebe?|beheben|analysier|prüf|pruef|teste?n?|ändere?|aendere?|refactor|deploye?|installier|erstell|setz|konfigurier|mock|erklär|erklaer|indexier|optimier)\w*/i;
const CODE_PROBLEM = /\b(stacktrace|konflikt|conflict|error|exception|rejection|failed|fehlschlag)\b|schlägt fehl|schlaegt fehl|schlagen fehl|wirft|(?:startet|läuft|laeuft|funktioniert) nicht/i;
const CODE_SYNTAX = /(=>|;\s*$|\{\s*$|\bconst\b|\blet\b|\bfunction\b|\bimport\b|\bexport\b|\breturn\b|`{3}|\bSELECT\b.*\bFROM\b|\.(ts|tsx|js|jsx|mjs|py|sh|sql|go|rs|java|css|html)\b|[A-Za-z]+Error\b|\bexit code\b|\bmodule not found\b)/im;
const COMPLEX = /(\b(analysier|analyse|begründ|begruend|vergleich|plan|beweis|research|reason|debug|ursach)\w*|\w*(strategie|architektur|konzept|analyse)\b|\btrade-?offs?\b|\bkomplex\w*|\bwarum genau\b|\bzerlege\b|\babwäg\w*)/i;
const CONTINUATION = /^(?:ja[, ]+)?(?:bitte[, ]+)?(?:weiter|mach(?:e)? (?:das|weiter)|mach mal|umsetzen|setz(?:e)? (?:das )?um|ja bitte|und jetzt|passt das)(?: bitte)?[.!?]*$/i;
// Close definition questions. "What is the cause of the failure?" remains analysis.
const DEFINITION = /^(?:(?:kurz|einfach)[,:]?\s*)?(?:was (?:ist|sind|bedeutet|heißt|heisst)|wofür steht|what (?:is|are)|define|erklär(?:e)? mir(?: kurz)?|erklaer(?:e)? mir(?: kurz)?)\s+(?:(?:ein|eine|einen|der|die|das)\s+)?(?:python|typescript|javascript|json|yaml|react|docker|github|sql|ssh|api|regex|commit|merge|repository|plan|strategie|architektur|konzept)\s*[?.!]*$/i;
const EXTERNAL_EFFECT = /\b(e-?mail\w*|mail\w*|sms|anruf\w*|anrufen|ruf\w*\s+(?:\S+\s+){0,3}an\b|r(?:ü|ue)ckruf\w*|angebot\w*|rechnung\w*|k(?:ü|ue)ndig\w*|antworte\w*\s+(?:ihm|ihr|dem|der))/i;
const EFFECT_TOOLS = new Set(["email_send", "send_sms", "ruf_an", "plane_rueckruf", "propose_code_change", "execute_on_host", "create_subagent"]);
/** Share continuation handling between model, prompt and tool routing. */
export function isTaskContinuation(userText: string): boolean { return CONTINUATION.test(userText.trim()); }
export function activeRoutingTask(userText: string, previousUserText?: string): string {
  return isTaskContinuation(userText) && previousUserText ? previousUserText : userText;
}
function profileFor(text: string): ModelProfile {
  if (text.length > 12000) return "long_context";
  if (DEFINITION.test(text.trim())) return "fast";
  if (text.length < 160 && /^(?:vielen\s+)?dank(?:e)?(?:\s|[,.!]|$)/i.test(text.trim()) && !CODE_ACTION.test(text) && !text.includes("?")) return "fast";
  if (CODE_SYNTAX.test(text) || (TECH.test(text) && (CODE_ACTION.test(text) || CODE_PROBLEM.test(text)))) return "code";
  if (text.length > 1200 || COMPLEX.test(text)) return "reasoning";
  return text.length < 260 && !/[?].*[?]/s.test(text) ? "fast" : "general";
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
export function routeLukasModel(input: RouteInput): ModelRoute {
  const text = input.userText ?? "";
  const tools = new Set(input.usedTools ?? []);
  const continuation = CONTINUATION.test(text.trim()) && input.previousUserText;
  let profile = profileFor(activeRoutingTask(text, input.previousUserText));
  let reason: string = continuation ? localizedCopy.reasonRouteLukasContinuationPreviousMandate : localizedCopy.reasonRouteLukasExpenditureCurrentTask;
  if (tools.has("execute_command") || tools.has("github_search_code") ||
      (tools.has("github_read_path") && (profile === "code" || CONTINUATION.test(text.trim())))) {
    if (profile !== "long_context") profile = "code";
    reason = localizedCopy.routeLukasModelCurrentCodeRepoArbeit;
  }
  /*
   * "Write Mr. K. that it will be Thursday" is short and without question - and ended up on
   * "almost". An e-mail, a call, an offer goes out in operator's name; there, an error costs more
   * than the larger model.
   */
  const task = activeRoutingTask(text, input.previousUserText);
  if (profile === "fast" && (EXTERNAL_EFFECT.test(task) || [...tools].some((t) => EFFECT_TOOLS.has(t)))) {
    profile = "general";
    reason = localizedCopy.routeLukasModelExternalImpactMailCallOffer;
  }
  const kinds = input.attachmentKinds ?? [];
  const visual = kinds.some((k) => /image|video|pdf|bild|dokument/i.test(k)) || (input.hasAttachments && kinds.length === 0);
  if (visual) { profile = "vision"; reason = "Bild/Video/PDF im aktuellen Kontext"; }
  const route = resolve(configured(profile, reason));
  logger.info({ ...route, iteration: input.iteration ?? 0 }, "Lukas model route");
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
