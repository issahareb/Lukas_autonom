// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Connect AI — without hoster variables, right in the assistant or dashboard. The model is the setup
 * path of Hermes Agent (NousResearch, MIT): a single catalog of all providers, separately by HOW you
 * connect — login (OAuth), your own key, locally. What makes Lukas better: - Each key is checked
 * against the provider BEFORE saving (retrieve model list). No "stored" that fails in the first chat
 * with 401. - Placeholders ("sk-xxxx", "your_api_key_here") and exchanged keys (anthropic key in the
 * OpenAI field) are immediately recognized. - Local servers (Ollama, LM Studio, llama.cpp, vLLM,
 * Jan) are searched instead of queried; found models are available for selection. - The login runs
 * in the browser or in the open AI field. The program window itself (OpenRouter, PKCE) — no
 * terminal, no copying. Keys are just locked up in the database (tresor.ts) and never leave the
 * server; the dashboard sees the last four characters. Deliberately NOT offered: "Login with
 * ChatGPT-/Claude-Subscription".These registrations are intended for the apps of the providers
 * themselves; to use them in a third-party program violates their terms and conditions and may cost
 * the account.
 */
import { db, kiZugaengeTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { entschluessele, tresorBereit, verschluessele } from "./tresor";
import { logger } from "./logger";

export type KiZugangId = "openai" | "anthropic" | "google" | "openrouter" | "endpunkt";
export type KiArt = "schluessel" | "anmeldung" | "lokal";

type Definition = {
  id: KiZugangId;
  name: string;
  /** Variable in which the key belongs (as in the hoster). */
  env: string;
  /** Other variables that count as "connected" on the hoster. */
  envAuch?: string[];
  /** How to recognize a real key (only indication of obvious error). */
  muster?: RegExp;
  /** Where you get a key. */
  schluesselUrl: string;
};

export const KI_DEFINITIONEN: Definition[] = [
  { id: "openai", name: "OpenAI", env: "AI_INTEGRATIONS_OPENAI_API_KEY", muster: /^sk-(?!ant-|or-)/, schluesselUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", name: "Anthropic (Claude)", env: "ANTHROPIC_API_KEY", muster: /^sk-ant-/, schluesselUrl: "https://console.anthropic.com/settings/keys" },
  { id: "google", name: "Google (Gemini)", env: "GEMINI_API_KEY", envAuch: ["GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"], muster: /^AIza/, schluesselUrl: "https://aistudio.google.com/apikey" },
  { id: "openrouter", name: "OpenRouter", env: "OPENROUTER_API_KEY", muster: /^sk-or-/, schluesselUrl: "https://openrouter.ai/keys" },
  { id: "endpunkt", name: "Eigener Endpunkt", env: "LUKAS_LOCAL_API_KEY", schluesselUrl: "" },
];

/** OpenAI-compatible providers and local servers as templates for "own endpoint". */
export const ENDPUNKT_VORLAGEN: Array<{ id: string; name: string; basisUrl: string; schluessel: boolean; lokal?: boolean; schluesselUrl?: string }> = [
  { id: "ollama", name: "Ollama", basisUrl: "http://127.0.0.1:11434/v1", schluessel: false, lokal: true },
  { id: "lmstudio", name: "LM Studio", basisUrl: "http://127.0.0.1:1234/v1", schluessel: false, lokal: true },
  { id: "llamacpp", name: "llama.cpp", basisUrl: "http://127.0.0.1:8080/v1", schluessel: false, lokal: true },
  { id: "vllm", name: "vLLM", basisUrl: "http://127.0.0.1:8000/v1", schluessel: false, lokal: true },
  { id: "jan", name: "Jan", basisUrl: "http://127.0.0.1:1337/v1", schluessel: false, lokal: true },
  { id: "xai", name: "xAI (Grok)", basisUrl: "https://api.x.ai/v1", schluessel: true, schluesselUrl: "https://console.x.ai" },
  { id: "deepseek", name: "DeepSeek", basisUrl: "https://api.deepseek.com/v1", schluessel: true, schluesselUrl: "https://platform.deepseek.com/api_keys" },
  { id: "mistral", name: "Mistral", basisUrl: "https://api.mistral.ai/v1", schluessel: true, schluesselUrl: "https://console.mistral.ai/api-keys" },
  { id: "groq", name: "Groq", basisUrl: "https://api.groq.com/openai/v1", schluessel: true, schluesselUrl: "https://console.groq.com/keys" },
  { id: "zai", name: "Z.AI (GLM)", basisUrl: "https://api.z.ai/api/paas/v4", schluessel: true, schluesselUrl: "https://z.ai/manage-apikey/apikey-list" },
  { id: "moonshot", name: "Moonshot (Kimi)", basisUrl: "https://api.moonshot.ai/v1", schluessel: true, schluesselUrl: "https://platform.moonshot.ai/console/api-keys" },
  { id: "together", name: "Together AI", basisUrl: "https://api.together.xyz/v1", schluessel: true, schluesselUrl: "https://api.together.ai/settings/api-keys" },
  { id: "fireworks", name: "Fireworks", basisUrl: "https://api.fireworks.ai/inference/v1", schluessel: true, schluesselUrl: "https://fireworks.ai/account/api-keys" },
];

const PLATZHALTER = new Set(["*", "**", "***", "changeme", "your_api_key", "your_api_key_here", "your-api-key", "placeholder", "example", "dummy", "null", "none", "test"]);

/** Empty, placeholder or obviously cut off? Not checking at all. */
export function istPlatzhalter(wert: string): boolean {
  const w = wert.trim().toLowerCase();
  if (w.length < 8 || PLATZHALTER.has(w)) return true;
  if (w.startsWith("your_") && w.endsWith("_here")) return true;
  for (const p of ["sk-", "sk-ant-", "sk-or-", "aiza"]) {
    if (w.startsWith(p) && /^x+$/.test(w.slice(p.length).replace(/[-_]/g, ""))) return true;
  }
  return /^[x*•.\-_ ]+$/.test(w);
}

/** Recognizes a key that obviously belongs to another provider. */
export function falscherAnbieter(id: KiZugangId, wert: string): KiZugangId | null {
  const w = wert.trim();
  if (id === "endpunkt") return null;
  for (const d of KI_DEFINITIONEN) {
    if (d.id === id || !d.muster || d.id === "endpunkt") continue;
    if (d.muster.test(w) && !(KI_DEFINITIONEN.find((x) => x.id === id)?.muster?.test(w))) return d.id;
  }
  return null;
}

/** Only the last four signs — enough to recognize, too little to abuse. */
export function maskiere(wert: string): string {
  const w = wert.trim();
  return w.length <= 8 ? "••••" : `••••${w.slice(-4)}`;
}

/* - - -- - Checking against the provider - */

const PRUEF_TIMEOUT = 10_000;

async function modelleAbrufen(url: string, headers: Record<string, string>): Promise<number> {
  const res = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(PRUEF_TIMEOUT) });
  if (res.status === 401 || res.status === 403) throw new Error("Der Anbieter lehnt den Schlüssel ab (ungültig oder ohne Berechtigung).");
  if (res.status === 429) throw new Error("Der Anbieter meldet zu viele Anfragen oder kein Guthaben. Später erneut versuchen.");
  if (!res.ok) throw new Error(`Der Anbieter antwortet mit HTTP ${res.status}.`);
  const data = (await res.json().catch(() => ({}))) as { data?: unknown[]; models?: unknown[] };
  return (data.data ?? data.models ?? []).length;
}

function basis(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/** Check an access without storing it. Provides the number of models. */
export async function pruefeZugang(id: KiZugangId, schluessel: string | undefined, basisUrl?: string): Promise<number> {
  const key = schluessel?.trim() ?? "";
  try {
    if (id === "openai") return await modelleAbrufen(`${basis(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL ?? "https://api.openai.com/v1")}/models`, { Authorization: `Bearer ${key}` });
    if (id === "anthropic") return await modelleAbrufen("https://api.anthropic.com/v1/models?limit=1000", { "x-api-key": key, "anthropic-version": "2023-06-01" });
    if (id === "google") return await modelleAbrufen("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": key });
    if (id === "openrouter") {
      // /models is public on OpenRouter — the key is checked on /key.
      const res = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(PRUEF_TIMEOUT) });
      if (res.status === 401 || res.status === 403) throw new Error("OpenRouter lehnt den Schlüssel ab.");
      if (!res.ok) throw new Error(`OpenRouter antwortet mit HTTP ${res.status}.`);
      return await modelleAbrufen("https://openrouter.ai/api/v1/models", {});
    }
    if (!basisUrl) throw new Error("Adresse des Endpunkts fehlt.");
    return await modelleAbrufen(`${basis(basisUrl)}/models`, key ? { Authorization: `Bearer ${key}` } : {});
  } catch (err) {
    if (err instanceof Error && /timeout|aborted/i.test(err.name + err.message)) throw new Error("Keine Antwort vom Anbieter (Zeitüberschreitung).");
    if (err instanceof TypeError) throw new Error("Anbieter nicht erreichbar. Adresse und Netzwerk prüfen.");
    throw err;
  }
}

/* - - -- - Applying to the term - */

/*
 * What was already in the environment at launch, the hoster set — that remains untouched. Everything
 * that this file sets itself, it remembers, so that "Disappear" removes exactly that and nothing
 * else.
 */
const VARIABLEN = ["AI_INTEGRATIONS_OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY", "OPENROUTER_API_KEY", "LUKAS_LOCAL_BASE_URL", "LUKAS_LOCAL_API_KEY"];
const vomHoster = new Set(VARIABLEN.filter((n) => process.env[n]?.trim()));
const vonUns = new Set<string>();

function setze(name: string, wert: string | null | undefined): void {
  if (vomHoster.has(name)) return;
  if (wert) { process.env[name] = wert; vonUns.add(name); }
  else if (vonUns.has(name)) { delete process.env[name]; vonUns.delete(name); }
}

type Zeile = typeof kiZugaengeTable.$inferSelect;
let zeilen: Zeile[] = [];

function wende(z: Zeile[]): void {
  const nach = new Map(z.map((r) => [r.id, r]));
  const klar = (r?: Zeile) => {
    if (!r?.geheim) return null;
    try { return entschluessele(r.geheim); }
    catch (err) { logger.warn({ anbieter: r.id, err: err instanceof Error ? err.message : "?" }, "AI access not decryptable"); return null; }
  };
  setze("AI_INTEGRATIONS_OPENAI_API_KEY", klar(nach.get("openai")));
  setze("ANTHROPIC_API_KEY", klar(nach.get("anthropic")));
  setze("GEMINI_API_KEY", klar(nach.get("google")));
  setze("OPENROUTER_API_KEY", klar(nach.get("openrouter")));
  const e = nach.get("endpunkt");
  setze("LUKAS_LOCAL_BASE_URL", e?.basisUrl ?? null);
  setze("LUKAS_LOCAL_API_KEY", klar(e));
}

export async function ladeKiZugaenge(): Promise<void> {
  try {
    zeilen = await db.select().from(kiZugaengeTable);
    wende(zeilen);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : "?" }, "AI access not readable");
  }
}

export type ZugangStand = {
  id: KiZugangId;
  name: string;
  verbunden: boolean;
  /** hoster = variable at the hoster, dashboard = connected here */
  quelle: "hoster" | "dashboard" | null;
  art?: KiArt;
  hinweis?: string;
  basisUrl?: string | null;
  bezeichnung?: string | null;
  schluesselUrl: string;
};

export function kiZugaengeUebersicht(): { zugaenge: ZugangStand[]; vorlagen: typeof ENDPUNKT_VORLAGEN; tresor: boolean } {
  const zugaenge = KI_DEFINITIONEN.map((d): ZugangStand => {
    const hoster = [d.env, ...(d.envAuch ?? []), ...(d.id === "endpunkt" ? ["LUKAS_LOCAL_BASE_URL"] : [])].some((n) => vomHoster.has(n));
    const z = zeilen.find((r) => r.id === d.id);
    let hinweis: string | undefined;
    if (z?.geheim) { try { hinweis = maskiere(entschluessele(z.geheim)); } catch { hinweis = "nicht lesbar"; } }
    return {
      id: d.id, name: d.id === "endpunkt" && z?.bezeichnung ? z.bezeichnung : d.name,
      verbunden: hoster || !!z,
      quelle: hoster ? "hoster" : z ? "dashboard" : null,
      art: z?.art as KiArt | undefined,
      hinweis, basisUrl: z?.basisUrl ?? null, bezeichnung: z?.bezeichnung ?? null,
      schluesselUrl: d.schluesselUrl,
    };
  });
  return { zugaenge, vorlagen: ENDPUNKT_VORLAGEN, tresor: tresorBereit() };
}

export class ZugangsFehler extends Error {}

/**
 * Check, lock, store, apply. throws access errors with a message that you can show to the operator
 * (never with the key in it).
 */
export async function verbindeKi(input: { id: string; schluessel?: unknown; basisUrl?: unknown; bezeichnung?: unknown; art?: KiArt }): Promise<{ modelle: number }> {
  const def = KI_DEFINITIONEN.find((d) => d.id === input.id);
  if (!def) throw new ZugangsFehler("Unbekannter Anbieter.");
  const schluessel = typeof input.schluessel === "string" ? input.schluessel.trim() : "";
  const basisUrl = typeof input.basisUrl === "string" ? input.basisUrl.trim() : "";
  const bezeichnung = typeof input.bezeichnung === "string" ? input.bezeichnung.trim().slice(0, 60) : "";
  if ([def.env, ...(def.envAuch ?? [])].some((n) => vomHoster.has(n))) {
    throw new ZugangsFehler(`${def.name} ist schon beim Hoster hinterlegt (${def.env}). Diese Variable gilt.`);
  }

  if (def.id === "endpunkt") {
    let url: URL;
    try { url = new URL(basisUrl); } catch { throw new ZugangsFehler("Bitte eine vollständige Adresse angeben, z. B. http://127.0.0.1:11434/v1"); }
    if (!/^https?:$/.test(url.protocol)) throw new ZugangsFehler("Nur http- und https-Adressen.");
    if (schluessel && istPlatzhalter(schluessel)) throw new ZugangsFehler("Das sieht nach einem Platzhalter aus, nicht nach einem echten Schlüssel.");
  } else {
    if (!schluessel) throw new ZugangsFehler("Bitte den Schlüssel einfügen.");
    if (istPlatzhalter(schluessel)) throw new ZugangsFehler("Das sieht nach einem Platzhalter aus, nicht nach einem echten Schlüssel.");
    const anders = falscherAnbieter(def.id, schluessel);
    if (anders) throw new ZugangsFehler(`Das ist ein Schlüssel von ${KI_DEFINITIONEN.find((d) => d.id === anders)!.name}, nicht von ${def.name}.`);
  }
  if ((schluessel || def.id !== "endpunkt") && !tresorBereit()) {
    throw new ZugangsFehler("Schlüssel können erst gespeichert werden, wenn LUKAS_TRESOR_SCHLUESSEL gesetzt ist (eine lange, zufällige Passphrase) — oder LUKAS_DATEN_DIR auf einen dauerhaften Ordner zeigt, dann erzeugt Lukas ihn selbst. Docker-Image, Installer und Desktop-Programm erledigen das automatisch.");
  }

  let modelle: number;
  try { modelle = await pruefeZugang(def.id, schluessel || undefined, basisUrl || undefined); }
  catch (err) { throw new ZugangsFehler(err instanceof Error ? err.message : "Prüfung fehlgeschlagen."); }

  const werte = {
    art: input.art ?? (def.id === "endpunkt" && !schluessel ? "lokal" : "schluessel"),
    geheim: schluessel ? verschluessele(schluessel) : null,
    basisUrl: def.id === "endpunkt" ? basis(basisUrl) : null,
    bezeichnung: bezeichnung || null,
    updatedAt: new Date(),
  };
  await db.insert(kiZugaengeTable).values({ id: def.id, ...werte })
    .onConflictDoUpdate({ target: kiZugaengeTable.id, set: werte });
  logger.info({ anbieter: def.id, art: werte.art, modelle }, "AI access linked");
  await ladeKiZugaenge();
  return { modelle };
}

export async function trenneKi(id: string): Promise<boolean> {
  if (!KI_DEFINITIONEN.some((d) => d.id === id)) return false;
  const geloescht = await db.delete(kiZugaengeTable).where(eq(kiZugaengeTable.id, id)).returning();
  await ladeKiZugaenge();
  return geloescht.length > 0;
}

/* - - -- - --- Search for local servers - */

/** Asks for the usual local addresses (fixed, no external input). */
export async function sucheLokal(): Promise<Array<{ id: string; name: string; basisUrl: string; modelle: string[] }>> {
  const kandidaten = ENDPUNKT_VORLAGEN.filter((v) => v.lokal);
  const ergebnisse = await Promise.all(kandidaten.map(async (v) => {
    try {
      const res = await fetch(`${v.basisUrl}/models`, { redirect: "error", signal: AbortSignal.timeout(1500) });
      if (!res.ok) return null;
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      return { id: v.id, name: v.name, basisUrl: v.basisUrl, modelle: (data.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean).slice(0, 50) };
    } catch { return null; }
  }));
  return ergebnisse.filter((e): e is NonNullable<typeof e> => !!e);
}

/* - - - Sign up with OpenRouter (OAuth PKCE) - -- - */

/*
 * Execution (https://openrouter.ai/docs/guides/overview/auth/oauth): The surface creates the
 * Verifier and Challenge, opens openrouter.ais/auth and gets a code back. Here, it is exchanged for
 * a key belonging to the operator and revocable in his OpenRouter account.
 */
export async function openrouterAnmeldung(code: unknown, verifier: unknown): Promise<{ modelle: number }> {
  if (typeof code !== "string" || !/^[\w-]{8,512}$/.test(code)) throw new ZugangsFehler("Ungültiger Anmeldecode.");
  if (typeof verifier !== "string" || !/^[\w.~-]{43,128}$/.test(verifier)) throw new ZugangsFehler("Ungültige Anmeldung (Verifier).");
  if (!tresorBereit()) throw new ZugangsFehler("Anmeldung möglich, sobald beim Hoster LUKAS_TRESOR_SCHLUESSEL gesetzt ist.");
  const res = await fetch("https://openrouter.ai/api/v1/auth/keys", {
    method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => { throw new ZugangsFehler("OpenRouter nicht erreichbar."); });
  if (res.status === 403) throw new ZugangsFehler("OpenRouter hat den Code abgelehnt (abgelaufen oder schon benutzt). Bitte erneut anmelden.");
  if (!res.ok) throw new ZugangsFehler(`OpenRouter-Anmeldung fehlgeschlagen (HTTP ${res.status}).`);
  const key = String(((await res.json().catch(() => ({}))) as { key?: unknown }).key ?? "").trim();
  if (!key) throw new ZugangsFehler("OpenRouter hat keinen Schlüssel geliefert.");
  return verbindeKi({ id: "openrouter", schluessel: key, art: "anmeldung" });
}
