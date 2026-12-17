// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Modellkatalog fuer die Modellwahl im Dashboard.
 *
 * Welche Anbieter verbunden sind, ergibt sich allein aus den API-Schluesseln
 * beim Hoster (Railway-Variablen). Welche Modelle es gibt, fragt Lukas live
 * beim Anbieter ab, statt eine Liste im Code zu pflegen: neue Modelle wie
 * GPT-6.3 oder Claude Fable erscheinen so ohne Update. Die Antworten werden
 * zehn Minuten zwischengespeichert.
 *
 * Schluessel verlassen den Server nie; das Dashboard sieht nur, OB einer
 * gesetzt ist und wie die Variable heisst.
 */
import {
  OPENROUTER_BASE_URL, directRoute, localApiKey, localBaseUrl, profilAngabe, stimmAngabe,
  type LukasProvider, type ModelProfile, type ModellQuelle,
} from "./ai/model-router";
import { modellWahlJetzt, type ModellWahl, type WahlPlatz } from "../../../../lib/lukas-core/src/modell/modellwahl";
import { automatischeWahl, setzeAutoWahl, autoWahlJetzt, type AutoWahl } from "../../../../lib/lukas-core/src/modell/auto-wahl";
import { premiumKandidaten, setzePremiumKandidaten, beiModellWechsel } from "../../../../lib/lukas-core/src/modell/eskalation";
import { logger } from "./logger";

// Jeder Modellwechsel durch die Premium-Eskalation steht auch im Server-Log.
beiModellWechsel((w) => logger.info({ modellWechsel: w }, "Modellwechsel durch Eskalation"));

export type KatalogModell = { id: string; name: string };
export type KatalogAnbieter = {
  id: LukasProvider;
  name: string;
  verbunden: boolean;
  /** Name der Variable, in die der Schluessel gehoert (nie der Wert). */
  schluessel: string;
  modelle: KatalogModell[];
  fehler?: string;
};
export type KatalogPlatz = {
  platz: WahlPlatz;
  /** Gewaehlte Angabe im Dashboard, falls vorhanden. */
  gewaehlt?: string;
  /** Angabe, die gerade gilt, und woher sie kommt. */
  gilt?: string;
  quelle?: ModellQuelle;
  /** Tatsaechlich genutzte Route nach Ersatzregeln (Anbieter nicht verbunden). */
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

// Chatfaehige Modelle; Bild-, Audio-, Embedding- und Moderationsmodelle passen nicht in die Rollen.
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

/** Alle Anbieter mit Verbindungsstatus und, falls verbunden, ihren Modellen. */
export async function modellKatalog(neu = false): Promise<KatalogAnbieter[]> {
  const katalog = await ladeKatalog(neu);
  // Jede frische Liste aktualisiert die automatische Wahl. Leere Listen
  // (Anbieter gerade nicht erreichbar) lassen die bisherige Wahl stehen.
  const auto = automatischeWahl(katalog);
  if (Object.keys(auto).length) setzeAutoWahl(auto);
  const premium = premiumKandidaten(katalog);
  if (Object.keys(premium).length) setzePremiumKandidaten(premium);
  return katalog;
}

/** Automatisch gewaehlte Modelle (je Aufgabe), wie sie gerade gelten. */
export function automatischGewaehlt(): AutoWahl {
  return autoWahlJetzt();
}

let autoTakt: NodeJS.Timeout | null = null;
/** Beim Start und danach alle sechs Stunden: Katalog laden, Automatik neu waehlen. */
export function starteAutoWahl(): void {
  if (autoTakt) return;
  const lauf = () => void modellKatalog(true).catch((err) => logger.warn({ err }, "Automatische Modellwahl fehlgeschlagen"));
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
      logger.warn({ err, anbieter: a.id }, "Modellliste nicht geladen");
      return { ...a, modelle: treffer?.modelle ?? [], fehler: "Modellliste nicht abrufbar. Schlüssel prüfen." };
    }
  }));
}

const PROFILE: ModelProfile[] = ["fast", "general", "reasoning", "code", "vision", "long_context"];

/** Was je Platz gewaehlt ist, was gilt und was tatsaechlich laeuft. */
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

/** Ist der Anbieter einer Angabe verbunden? Sonst wuerde die Wahl still ersetzt. */
export function anbieterVerbunden(spec: string): boolean {
  const id = spec.split(":")[0] as LukasProvider;
  return anbieterListe().some((a) => a.id === id && a.verbunden);
}

/** Namen der verbundenen Anbieter (fuer das Selbstbild im Prompt). */
export function verbundeneAnbieter(): string[] {
  return anbieterListe().filter((a) => a.verbunden).map((a) => a.name);
}
