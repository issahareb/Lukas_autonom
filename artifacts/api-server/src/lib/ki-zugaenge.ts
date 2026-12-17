// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * KI verbinden — ohne Hoster-Variablen, direkt im Assistenten oder Dashboard.
 *
 * Vorbild ist der Einrichtungsweg von Hermes Agent (NousResearch, MIT): ein
 * einziger Katalog aller Anbieter, getrennt nach WIE man sich verbindet —
 * Anmelden (OAuth), eigener Schluessel, lokal. Was Lukas besser macht:
 *  - Jeder Schluessel wird VOR dem Speichern gegen den Anbieter geprueft
 *    (Modellliste abrufen). Kein "gespeichert", das beim ersten Chat mit 401
 *    scheitert.
 *  - Platzhalter ("sk-xxxx", "your_api_key_here") und vertauschte Schluessel
 *    (Anthropic-Schluessel im OpenAI-Feld) werden sofort erkannt.
 *  - Lokale Server (Ollama, LM Studio, llama.cpp, vLLM, Jan) werden gesucht
 *    statt abgefragt; gefundene Modelle stehen gleich zur Wahl.
 *  - Die Anmeldung laeuft im Browser bzw. Programmfenster selbst (OpenRouter,
 *    PKCE) — kein Terminal, kein Kopieren.
 *
 * Schluessel liegen nur verschluesselt in der Datenbank (tresor.ts) und
 * verlassen den Server nie; das Dashboard sieht die letzten vier Zeichen.
 * Eine beim Hoster gesetzte Variable gewinnt immer.
 *
 * Bewusst NICHT angeboten: "Mit ChatGPT-/Claude-Abo anmelden". Diese
 * Anmeldungen sind fuer die Apps der Anbieter selbst gedacht; sie in einem
 * fremden Programm zu nutzen, verstoesst gegen deren Bedingungen und kann
 * das Konto kosten.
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
  /** Variable, in die der Schluessel gehoert (wie beim Hoster). */
  env: string;
  /** Weitere Variablen, die beim Hoster als "verbunden" zaehlen. */
  envAuch?: string[];
  /** Woran man einen echten Schluessel erkennt (nur Hinweis bei offensichtlichem Fehler). */
  muster?: RegExp;
  /** Wo man einen Schluessel bekommt. */
  schluesselUrl: string;
};

export const KI_DEFINITIONEN: Definition[] = [
  { id: "openai", name: "OpenAI", env: "AI_INTEGRATIONS_OPENAI_API_KEY", muster: /^sk-(?!ant-|or-)/, schluesselUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", name: "Anthropic (Claude)", env: "ANTHROPIC_API_KEY", muster: /^sk-ant-/, schluesselUrl: "https://console.anthropic.com/settings/keys" },
  { id: "google", name: "Google (Gemini)", env: "GEMINI_API_KEY", envAuch: ["GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"], muster: /^AIza/, schluesselUrl: "https://aistudio.google.com/apikey" },
  { id: "openrouter", name: "OpenRouter", env: "OPENROUTER_API_KEY", muster: /^sk-or-/, schluesselUrl: "https://openrouter.ai/keys" },
  { id: "endpunkt", name: "Eigener Endpunkt", env: "LUKAS_LOCAL_API_KEY", schluesselUrl: "" },
];

/** OpenAI-kompatible Anbieter und lokale Server als Vorlagen fuer "Eigener Endpunkt". */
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

/** Leer, Platzhalter oder offensichtlich abgeschnitten? Dann gar nicht erst pruefen. */
export function istPlatzhalter(wert: string): boolean {
  const w = wert.trim().toLowerCase();
  if (w.length < 8 || PLATZHALTER.has(w)) return true;
  if (w.startsWith("your_") && w.endsWith("_here")) return true;
  for (const p of ["sk-", "sk-ant-", "sk-or-", "aiza"]) {
    if (w.startsWith(p) && /^x+$/.test(w.slice(p.length).replace(/[-_]/g, ""))) return true;
  }
  return /^[x*•.\-_ ]+$/.test(w);
}

/** Erkennt einen Schluessel, der offensichtlich zu einem anderen Anbieter gehoert. */
export function falscherAnbieter(id: KiZugangId, wert: string): KiZugangId | null {
  const w = wert.trim();
  if (id === "endpunkt") return null;
  for (const d of KI_DEFINITIONEN) {
    if (d.id === id || !d.muster || d.id === "endpunkt") continue;
    if (d.muster.test(w) && !(KI_DEFINITIONEN.find((x) => x.id === id)?.muster?.test(w))) return d.id;
  }
  return null;
}

/** Nur die letzten vier Zeichen — genug zum Wiedererkennen, zu wenig zum Missbrauch. */
export function maskiere(wert: string): string {
  const w = wert.trim();
  return w.length <= 8 ? "••••" : `••••${w.slice(-4)}`;
}

/* ---------- Pruefen gegen den Anbieter ---------- */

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

/** Prueft einen Zugang, ohne ihn zu speichern. Liefert die Zahl der Modelle. */
export async function pruefeZugang(id: KiZugangId, schluessel: string | undefined, basisUrl?: string): Promise<number> {
  const key = schluessel?.trim() ?? "";
  try {
    if (id === "openai") return await modelleAbrufen(`${basis(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL ?? "https://api.openai.com/v1")}/models`, { Authorization: `Bearer ${key}` });
    if (id === "anthropic") return await modelleAbrufen("https://api.anthropic.com/v1/models?limit=1000", { "x-api-key": key, "anthropic-version": "2023-06-01" });
    if (id === "google") return await modelleAbrufen("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": key });
    if (id === "openrouter") {
      // /models ist bei OpenRouter oeffentlich — der Schluessel wird an /key geprueft.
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

/* ---------- Anwenden auf die Laufzeit ---------- */

/*
 * Was beim Start schon in der Umgebung stand, hat der Hoster gesetzt — das
 * bleibt unangetastet. Alles, was diese Datei selbst setzt, merkt sie sich,
 * damit "Trennen" genau das wieder entfernt und nichts anderes.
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
    catch (err) { logger.warn({ anbieter: r.id, err: err instanceof Error ? err.message : "?" }, "KI-Zugang nicht entschlüsselbar"); return null; }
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
    logger.warn({ err: err instanceof Error ? err.message : "?" }, "KI-Zugänge nicht lesbar");
  }
}

export type ZugangStand = {
  id: KiZugangId;
  name: string;
  verbunden: boolean;
  /** hoster = Variable beim Hoster, dashboard = hier verbunden */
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
 * Pruefen, verschluesseln, speichern, anwenden. Wirft ZugangsFehler mit einer
 * Meldung, die man dem Betreiber zeigen kann (nie mit dem Schluessel darin).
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
  logger.info({ anbieter: def.id, art: werte.art, modelle }, "KI-Zugang verbunden");
  await ladeKiZugaenge();
  return { modelle };
}

export async function trenneKi(id: string): Promise<boolean> {
  if (!KI_DEFINITIONEN.some((d) => d.id === id)) return false;
  const geloescht = await db.delete(kiZugaengeTable).where(eq(kiZugaengeTable.id, id)).returning();
  await ladeKiZugaenge();
  return geloescht.length > 0;
}

/* ---------- Lokale Server suchen ---------- */

/** Fragt die ueblichen lokalen Adressen ab (fest, keine Eingabe von aussen). */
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

/* ---------- Anmeldung bei OpenRouter (OAuth PKCE) ---------- */

/*
 * Ablauf (https://openrouter.ai/docs/guides/overview/auth/oauth): Die
 * Oberflaeche erzeugt Verifier und Challenge, oeffnet openrouter.ai/auth und
 * bekommt einen Code zurueck. Hier wird er gegen einen Schluessel getauscht,
 * der dem Betreiber gehoert und in seinem OpenRouter-Konto widerrufbar ist.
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
