// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Auftragslokaler Lese-Cache fuer idempotente R0-Werkzeuge.
 *
 * Dieselbe Seite, dieselbe Datei, dieselbe Suche innerhalb weniger Minuten
 * ein zweites Mal zu holen kostet Zeit, Netz und — weil das Ergebnis erneut
 * als frischer Text in den Verlauf geht — Tokens im ungecachten Teil. Das
 * passiert oft: Lukas prueft "noch einmal nach", oder ein zweiter Teilauftrag
 * braucht dieselbe Quelle.
 *
 * Grenzen, bewusst eng:
 *   - nur lesende, idempotente Werkzeuge (Liste unten), nie Gedaechtnis
 *     oder Postfach (die aendern sich durch Lukas selbst)
 *   - Fehler werden nie gemerkt
 *   - 5 Minuten, hoechstens 200 Eintraege
 *   - jede Aktion mit Wirkung (alles ausser R0) leert den Cache: nach einem
 *     Commit oder Deploy muss die Datei frisch gelesen werden
 */
import { auftragsSpeicher } from "./ai/ergebnis-ablage";

const CACHEBAR = new Set(["fetch_url", "browse_page", "github_read_path", "github_search_code", "github_list_repos", "web_search"]);
const TTL_MS = Number(process.env.LUKAS_LESE_CACHE_TTL_MS ?? 5 * 60_000);
const MAX = 200;
const cache = auftragsSpeicher(() => ({
  ablage: new Map<string, { text: string; bis: number }>(),
  treffer: 0,
}));

function stabil(wert: unknown): string {
  if (Array.isArray(wert)) return `[${wert.map(stabil).join(",")}]`;
  if (wert && typeof wert === "object") return `{${Object.keys(wert).sort().map(k => `${JSON.stringify(k)}:${stabil((wert as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(wert ?? null);
}

export const istCachebar = (name: string) => CACHEBAR.has(name) && TTL_MS > 0;
const schluessel = (name: string, input: Record<string, unknown>) => `${name}:${stabil(input)}`;

export function leseCacheHole(name: string, input: Record<string, unknown>, jetzt = Date.now()): string | undefined {
  if (!istCachebar(name)) return undefined;
  const state = cache();
  if (!state) return undefined;
  const { ablage } = state;
  const k = schluessel(name, input);
  const e = ablage.get(k);
  if (!e) return undefined;
  if (e.bis <= jetzt) { ablage.delete(k); return undefined; }
  state.treffer++;
  return e.text;
}

export function leseCacheMerke(name: string, input: Record<string, unknown>, text: string, jetzt = Date.now()): void {
  if (!istCachebar(name) || typeof text !== "string" || /^\s*(?:Fehler|Error)\b/i.test(text)) return;
  const ablage = cache()?.ablage;
  if (!ablage) return;
  const k = schluessel(name, input);
  ablage.delete(k);
  ablage.set(k, { text, bis: jetzt + TTL_MS });
  while (ablage.size > MAX) ablage.delete(ablage.keys().next().value as string);
}

export function leseCacheLeeren(): void { cache()?.ablage.clear(); }
export const leseCacheStand = () => ({ eintraege: cache()?.ablage.size ?? 0, treffer: cache()?.treffer ?? 0 });
