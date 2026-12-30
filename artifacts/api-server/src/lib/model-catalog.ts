// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libModelCatalogMessages as localizedCopy } from "../locales/de";
/*
 * The model catalog for the model selection in the dashboard. which providers are connected is
 * determined solely by the API keys in the hoster (railway variables). Lukas asks which models are
 * available live from the provider instead of maintaining a list in the code: new models such as
 * GPT-6.3 or Claude Fable appear without an update. Keys never leave the server; the dashboard only
 * sees if one is set and what the variable is called.
 */
import {
  isOpenRouterApi, directRoute, localApiKey, localBaseUrl, profileField, voiceField,
  type LukasProvider, type ModelProfile, type ModelSource,
} from "./ai/model-router";
import { inferenceMode } from "@workspace/lukas-core/model/inference-mode";
import { modelChoiceNow, type ModelChoice, type ChoiceSlot } from "../../../../lib/lukas-core/src/model/model-selection";
import { automaticChoice, setAutoChoice, autoChoiceNow, type AutoChoice } from "../../../../lib/lukas-core/src/model/auto-selection";
import { frontierModels, setFrontierModels } from "../../../../lib/lukas-core/src/model/frontier";
import { premiumCandidates, setPremiumCandidates, atModelSwitch } from "../../../../lib/lukas-core/src/model/escalation";
import { levelsFromAnthropic, levelsFromOpenRouter, reasoningLevels, setReasoningLevels, type Effort } from "../../../../lib/lukas-core/src/model/reasoning";
import { catalogRate, setCatalogRates, type Rate } from "@workspace/lukas-core/usage/prices";
import { logger } from "./logger";

// Every model change due to the premium escalation is also in the server log.
atModelSwitch((w) => logger.info({ modellWechsel: w }, "Model change through escalation"));

export type CatalogModel = {
  id: string; name: string;
  /** Thinking levels a person can choose. Missing: the model has none. */
  denken?: Effort[];
  /** The provider says this model cannot call tools, so it cannot work as Lukas. */
  ohneWerkzeuge?: true;
};
export type CatalogProvider = {
  id: LukasProvider;
  name: string;
  verbunden: boolean;
  /** Name of the variable in which the key belongs (never the value). */
  schluessel: string;
  modelle: CatalogModel[];
  fehler?: string;
};
export type CatalogSlot = {
  platz: ChoiceSlot;
  /** Selected information in the dashboard, if available. */
  gewaehlt?: string;
  /** A statement that is valid and where it comes from. */
  gilt?: string;
  quelle?: ModelSource;
  /** Actually used route according to substitute rules (provider not connected). */
  aktiv?: string;
};

const CACHE_MS = 10 * 60_000;
const TIMEOUT_MS = 8_000;
const cache = new Map<string, { bis: number; modelle: CatalogModel[] }>();

function env(...names: string[]): string | undefined {
  for (const n of names) {
    const v = process.env[n]?.trim().replace(/^["']+/, "").replace(/["'\s]+$/, "");
    if (v) return v;
  }
  return undefined;
}

function openaiBase(): string {
  return (env("AI_INTEGRATIONS_OPENAI_BASE_URL") ?? "https://api.openai.com/v1").replace(/\/+$/, "");
}

// Chat-able models; image, audio, embedding and moderation models do not fit into the roles.
const OPENAI_NOT_CHAT = /(embedding|tts|whisper|transcribe|audio|realtime|dall-e|image|moderation|search|davinci|babbage|-live|computer-use)/i;

async function getJson(url: string, headers: Record<string, string>): Promise<any> {
  const res = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function loadModels(providerValue: LukasProvider): Promise<CatalogModel[]> {
  if (providerValue === "openai") {
    const data = await getJson(openaiBase() + "/models", { Authorization: `Bearer ${env("AI_INTEGRATIONS_OPENAI_API_KEY")}` });
    return (data?.data ?? [])
      .map((m: any) => String(m?.id ?? ""))
      .filter((id: string) => id && /^(gpt-|o\d|chatgpt-)/i.test(id) && !OPENAI_NOT_CHAT.test(id))
      .map((id: string) => ({ id, name: id }));
  }
  if (providerValue === "anthropic") {
    const data = await getJson("https://api.anthropic.com/v1/models?limit=1000", {
      "x-api-key": env("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01",
    });
    setReasoningLevels("anthropic", (data?.data ?? []).map((m: any) => [String(m.id), levelsFromAnthropic(m.capabilities)]));
    return (data?.data ?? []).map((m: any) => ({ id: String(m.id), name: String(m.display_name || m.id) }));
  }
  if (providerValue === "google") {
    const key = env("GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY")!;
    const data = await getJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": key });
    return (data?.models ?? [])
      .filter((m: any) => (m?.supportedGenerationMethods ?? []).includes("generateContent"))
      .map((m: any) => {
        const id = String(m.name ?? "").replace(/^models\//, "");
        return { id, name: String(m.displayName || id) };
      })
      .filter((m: CatalogModel) => m.id && !/embedding|aqa|imagen|tts/i.test(m.id));
  }
  const base = localBaseUrl()!.replace(/\/+$/, "");
  const key = localApiKey();
  const data = await getJson(base + "/models", key ? { Authorization: `Bearer ${key}` } : {});
  // Only OpenRouter publishes binding prices here. Another server's numbers prove nothing.
  setCatalogRates(isOpenRouterApi(base) ? (data?.data ?? []).flatMap((m: any): [string, Rate][] => {
    const rate = catalogRate(m?.pricing);
    return rate ? [["local:" + String(m.id), rate]] : [];
  }) : []);
  if (isOpenRouterApi(base)) {
    setReasoningLevels("local", (data?.data ?? []).map((m: any) => [String(m.id), levelsFromOpenRouter(m.reasoning)]));
  }
  return (data?.data ?? []).map((m: any) => ({
    id: String(m.id), name: String(m.name || m.id),
    ...(Array.isArray(m.supported_parameters) && !m.supported_parameters.includes("tools") ? { ohneWerkzeuge: true as const } : {}),
  }));
}

function providerList(): Array<Omit<CatalogProvider, "modelle">> {
  const local = localBaseUrl();
  const mode = inferenceMode();
  if (mode === "invalid") return [];
  if (mode === "europe" || mode === "local") {
    const europe = mode === "europe";
    return [{
      id: "local", name: europe ? "OpenRouter Europe" : "Loopback",
      verbunden: !!local, schluessel: europe ? "OPENROUTER_API_KEY" : "LUKAS_LOCAL_BASE_URL",
    }];
  }
  const openrouter = isOpenRouterApi(local);
  return [
    { id: "openai", name: "OpenAI", verbunden: !!env("AI_INTEGRATIONS_OPENAI_API_KEY"), schluessel: "AI_INTEGRATIONS_OPENAI_API_KEY" },
    { id: "anthropic", name: "Anthropic (Claude)", verbunden: !!env("ANTHROPIC_API_KEY"), schluessel: "ANTHROPIC_API_KEY" },
    { id: "google", name: "Google (Gemini)", verbunden: !!env("GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"), schluessel: "GEMINI_API_KEY" },
    {
      id: "local",
      name: openrouter ? "OpenRouter" : local ? "Eigener Endpunkt" : "OpenRouter / eigener Endpunkt",
      verbunden: !!local,
      schluessel: openrouter || !local ? "OPENROUTER_API_KEY" : "LUKAS_LOCAL_BASE_URL",
    },
  ];
}

/** All providers with connection status and, if connected, their models. */
export async function modelCatalog(newValue = false): Promise<CatalogProvider[]> {
  const catalog = await loadCatalog(newValue);
  // Every fresh list updates the automatic choice. Empty lists (providers not available at the
  // moment) leave the previous choice.
  const auto = automaticChoice(catalog);
  if (Object.keys(auto).length) setAutoChoice(auto);
  const premium = premiumCandidates(catalog);
  if (Object.keys(premium).length) setPremiumCandidates(premium);
  const frontier = frontierModels(catalog);
  if (frontier.length) setFrontierModels(frontier);
  return catalog;
}

/** Automatically selected models (per task) as they apply. */
export function isAutomaticallySelected(): AutoChoice {
  return autoChoiceNow();
}

let autoInterval: NodeJS.Timeout | null = null;
/** At the start and every six hours thereafter: loading the catalogue, re-choose the automatic system. */
export function startAutoChoice(): void {
  if (autoInterval) return;
  const run = () => void modelCatalog(true).catch((err) => logger.warn({ err }, "Automatic model selection failed"));
  run();
  autoInterval = setInterval(run, 6 * 60 * 60_000);
  autoInterval.unref();
}

async function loadCatalog(newValue: boolean): Promise<CatalogProvider[]> {
  return Promise.all(providerList().map(async (a) => {
    if (!a.verbunden) return { ...a, modelle: [] };
    const keyIdentifier = a.id === "local" ? (localBaseUrl() ?? "") : a.id;
    const hits = cache.get(keyIdentifier);
    if (!newValue && hits && hits.bis > Date.now()) return { ...a, modelle: hits.modelle };
    try {
      const modelsValue = (await loadModels(a.id)).map(model => {
        const { efforts } = reasoningLevels({ provider: a.id, model: model.id });
        return efforts.length ? { ...model, denken: efforts } : model;
      }).sort((x, y) => y.id.localeCompare(x.id, "en", { numeric: true }));
      cache.set(keyIdentifier, { bis: Date.now() + CACHE_MS, modelle: modelsValue });
      return { ...a, modelle: modelsValue };
    } catch (err) {
      logger.warn({ err, anbieter: a.id }, "Model list not loaded");
      return { ...a, modelle: hits?.modelle ?? [], fehler: localizedCopy.fehlerLoadCatalogModelListNotAvailableCheck };
    }
  }));
}

const PROFILE: ModelProfile[] = ["fast", "general", "reasoning", "code", "vision", "long_context"];

/** What is the place, what is valid and what is actually going on. */
export function modelSlots(choice: ModelChoice = modelChoiceNow()): CatalogSlot[] {
  const slots: CatalogSlot[] = [{ platz: "haupt", gewaehlt: choice.haupt }];
  for (const p of PROFILE) {
    const field = profileField(p);
    const route = directRoute(p);
    slots.push({ platz: p, gewaehlt: choice[p], gilt: field.spec, quelle: field.quelle, aktiv: `${route.provider}:${route.model}` });
  }
  const voiceValue = voiceField();
  slots.push({ platz: "voice", gewaehlt: choice.voice, gilt: voiceValue.spec, quelle: voiceValue.quelle });
  return slots;
}

/** If the provider of a claim is connected, the choice would be quietly replaced. */
export function providerConnected(spec: string): boolean {
  const id = spec.split(":")[0] as LukasProvider;
  return providerList().some((a) => a.id === id && a.verbunden);
}

/** Names of the connected providers (for self-image in the prompt). */
export function connectedProvider(): string[] {
  return providerList().filter((a) => a.verbunden).map((a) => a.name);
}

// Preserve the existing module API for consumers.
export type { CatalogModel as KatalogModell };
export type { CatalogProvider as KatalogAnbieter };
export type { CatalogSlot as KatalogPlatz };
export { modelCatalog as modellKatalog };
export { isAutomaticallySelected as automatischGewaehlt };
export { startAutoChoice as starteAutoWahl };
export { modelSlots as modellPlaetze };
export { providerConnected as anbieterVerbunden };
export { connectedProvider as verbundeneAnbieter };
