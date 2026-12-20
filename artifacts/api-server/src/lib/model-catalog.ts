// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The model catalog for the model selection in the dashboard. which providers are connected is
 * determined solely by the API keys in the hoster (railway variables). Lukas asks which models are
 * available live from the provider instead of maintaining a list in the code: new models such as
 * GPT-6.3 or Claude Fable appear without an update. Keys never leave the server; the dashboard only
 * sees if one is set and what the variable is called.
 */
import {
  OPENROUTER_BASE_URL, directRoute, localApiKey, localBaseUrl, profilAngabe, stimmAngabe,
  type LukasProvider, type ModelProfile, type ModellQuelle,
} from "./ai/model-router";
import { modellWahlJetzt, type ModellWahl, type WahlPlatz } from "../../../../lib/lukas-core/src/model/model-selection";
import { automatischeWahl, setzeAutoWahl, autoWahlJetzt, type AutoWahl } from "../../../../lib/lukas-core/src/model/auto-selection";
import { premiumKandidaten, setzePremiumKandidaten, beiModellWechsel } from "../../../../lib/lukas-core/src/model/escalation";
import { logger } from "./logger";

// Every model change due to the premium escalation is also in the server log.
beiModellWechsel((w) => logger.info({ modellWechsel: w }, "Model change through escalation"));

export type KatalogModell = { id: string; name: string };
export type KatalogAnbieter = {
  id: LukasProvider;
  name: string;
  verbunden: boolean;
  /** Name of the variable in which the key belongs (never the value). */
  schluessel: string;
  modelle: KatalogModell[];
  fehler?: string;
};
export type KatalogPlatz = {
  platz: WahlPlatz;
  /** Selected information in the dashboard, if available. */
  gewaehlt?: string;
  /** A statement that is valid and where it comes from. */
  gilt?: string;
  quelle?: ModellQuelle;
  /** Actually used route according to substitute rules (provider not connected). */
  aktiv?: string;
};

const CACHE_MS = 10 * 60_000;
const TIMEOUT_MS = 8_000;
const cache = new Map<string, { bis: number; modelle: KatalogModell[] }>();

function env(...namen: string[]): string | undefined {
  for (const n of namen) {
    const v = process.env[n]?.trim().replace(/^["']+/, "").replace(/["'\s]+$/, "");
    if (v) return v;
  }
  return undefined;
}

function openaiBase(): string {
  return (env("AI_INTEGRATIONS_OPENAI_BASE_URL") ?? "https://api.openai.com/v1").replace(/\/+$/, "");
}

// Chat-able models; image, audio, embedding and moderation models do not fit into the roles.
const OPENAI_NICHT_CHAT = /(embedding|tts|whisper|transcribe|audio|realtime|dall-e|image|moderation|search|davinci|babbage|-live|computer-use)/i;

async function holeJson(url: string, headers: Record<string, string>): Promise<any> {
  const res = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function ladeModelle(anbieter: LukasProvider): Promise<KatalogModell[]> {
  if (anbieter === "openai") {
    const data = await holeJson(openaiBase() + "/models", { Authorization: `Bearer ${env("AI_INTEGRATIONS_OPENAI_API_KEY")}` });
    return (data?.data ?? [])
      .map((m: any) => String(m?.id ?? ""))
      .filter((id: string) => id && /^(gpt-|o\d|chatgpt-)/i.test(id) && !OPENAI_NICHT_CHAT.test(id))
      .map((id: string) => ({ id, name: id }));
  }
  if (anbieter === "anthropic") {
    const data = await holeJson("https://api.anthropic.com/v1/models?limit=1000", {
      "x-api-key": env("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01",
    });
    return (data?.data ?? []).map((m: any) => ({ id: String(m.id), name: String(m.display_name || m.id) }));
  }
  if (anbieter === "google") {
    const key = env("GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY")!;
    const data = await holeJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": key });
    return (data?.models ?? [])
      .filter((m: any) => (m?.supportedGenerationMethods ?? []).includes("generateContent"))
      .map((m: any) => {
        const id = String(m.name ?? "").replace(/^models\//, "");
        return { id, name: String(m.displayName || id) };
      })
      .filter((m: KatalogModell) => m.id && !/embedding|aqa|imagen|tts/i.test(m.id));
  }
  const base = localBaseUrl()!.replace(/\/+$/, "");
  const key = localApiKey();
  const data = await holeJson(base + "/models", key ? { Authorization: `Bearer ${key}` } : {});
  return (data?.data ?? []).map((m: any) => ({ id: String(m.id), name: String(m.name || m.id) }));
}

function anbieterListe(): Array<Omit<KatalogAnbieter, "modelle">> {
  const lokal = localBaseUrl();
  const openrouter = lokal === OPENROUTER_BASE_URL || /openrouter\.ai/i.test(lokal ?? "");
  return [
    { id: "openai", name: "OpenAI", verbunden: !!env("AI_INTEGRATIONS_OPENAI_API_KEY"), schluessel: "AI_INTEGRATIONS_OPENAI_API_KEY" },
    { id: "anthropic", name: "Anthropic (Claude)", verbunden: !!env("ANTHROPIC_API_KEY"), schluessel: "ANTHROPIC_API_KEY" },
    { id: "google", name: "Google (Gemini)", verbunden: !!env("GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"), schluessel: "GEMINI_API_KEY" },
    {
      id: "local",
      name: openrouter ? "OpenRouter" : lokal ? "Eigener Endpunkt" : "OpenRouter / eigener Endpunkt",
      verbunden: !!lokal,
      schluessel: openrouter || !lokal ? "OPENROUTER_API_KEY" : "LUKAS_LOCAL_BASE_URL",
    },
  ];
}

/** All providers with connection status and, if connected, their models. */
export async function modellKatalog(neu = false): Promise<KatalogAnbieter[]> {
  const katalog = await ladeKatalog(neu);
  // Every fresh list updates the automatic choice. Empty lists (providers not available at the
  // moment) leave the previous choice.
  const auto = automatischeWahl(katalog);
  if (Object.keys(auto).length) setzeAutoWahl(auto);
  const premium = premiumKandidaten(katalog);
  if (Object.keys(premium).length) setzePremiumKandidaten(premium);
  return katalog;
}

/** Automatically selected models (per task) as they apply. */
export function automatischGewaehlt(): AutoWahl {
  return autoWahlJetzt();
}

let autoTakt: NodeJS.Timeout | null = null;
/** At the start and every six hours thereafter: loading the catalogue, re-choose the automatic system. */
export function starteAutoWahl(): void {
  if (autoTakt) return;
  const lauf = () => void modellKatalog(true).catch((err) => logger.warn({ err }, "Automatic model selection failed"));
  lauf();
  autoTakt = setInterval(lauf, 6 * 60 * 60_000);
  autoTakt.unref();
}

async function ladeKatalog(neu: boolean): Promise<KatalogAnbieter[]> {
  return Promise.all(anbieterListe().map(async (a) => {
    if (!a.verbunden) return { ...a, modelle: [] };
    const schluesselKennung = a.id === "local" ? (localBaseUrl() ?? "") : a.id;
    const treffer = cache.get(schluesselKennung);
    if (!neu && treffer && treffer.bis > Date.now()) return { ...a, modelle: treffer.modelle };
    try {
      const modelle = (await ladeModelle(a.id)).sort((x, y) => y.id.localeCompare(x.id, "en", { numeric: true }));
      cache.set(schluesselKennung, { bis: Date.now() + CACHE_MS, modelle });
      return { ...a, modelle };
    } catch (err) {
      logger.warn({ err, anbieter: a.id }, "Model list not loaded");
      return { ...a, modelle: treffer?.modelle ?? [], fehler: "Modellliste nicht abrufbar. Schlüssel prüfen." };
    }
  }));
}

const PROFILE: ModelProfile[] = ["fast", "general", "reasoning", "code", "vision", "long_context"];

/** What is the place, what is valid and what is actually going on. */
export function modellPlaetze(wahl: ModellWahl = modellWahlJetzt()): KatalogPlatz[] {
  const plaetze: KatalogPlatz[] = [{ platz: "haupt", gewaehlt: wahl.haupt }];
  for (const p of PROFILE) {
    const angabe = profilAngabe(p);
    const route = directRoute(p);
    plaetze.push({ platz: p, gewaehlt: wahl[p], gilt: angabe.spec, quelle: angabe.quelle, aktiv: `${route.provider}:${route.model}` });
  }
  const stimme = stimmAngabe();
  plaetze.push({ platz: "voice", gewaehlt: wahl.voice, gilt: stimme.spec, quelle: stimme.quelle });
  return plaetze;
}

/** If the provider of a claim is connected, the choice would be quietly replaced. */
export function anbieterVerbunden(spec: string): boolean {
  const id = spec.split(":")[0] as LukasProvider;
  return anbieterListe().some((a) => a.id === id && a.verbunden);
}

/** Names of the connected providers (for self-image in the prompt). */
export function verbundeneAnbieter(): string[] {
  return anbieterListe().filter((a) => a.verbunden).map((a) => a.name);
}
