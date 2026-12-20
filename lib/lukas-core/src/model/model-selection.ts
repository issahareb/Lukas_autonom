// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Who runs Lukas decides for himself which AI he uses: OpenAI, Anthropic, Google, OpenRouter or a
 * separate endpoint. The API keys are located as environment variables in the hoster (Railway, VPS);
 * which model takes over which task, the operator chooses in the dashboard. It is stored in the
 * database (lukas_profil.model choice); the API server loads it here at start and after each change,
 * keeping the router synchronous and without database access. Profile environment variable
 * (LUKAS_MODEL_<PROFIL>) — for hosters who want to hardwire this. 2. Dashboard: Model for this task.
 * 3. Dashboard: Main model. 4. Environment variable LUKAS_CORE_MODel (old way). 5. Automatic: latest
 * matching model from the connected provider's live catalogue (auto-selection.ts).
 */

export const WAHL_PLAETZE = ["haupt", "fast", "general", "reasoning", "code", "vision", "long_context", "voice"] as const;
export type WahlPlatz = (typeof WAHL_PLAETZE)[number];
export type ModellWahl = Partial<Record<WahlPlatz, string>>;

const SPEC = /^(openai|anthropic|google|local):[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;

/** Checks a model specification "provider:modell-id". Empty means "not selected". */
export function istModellSpec(spec: unknown): spec is string {
  return typeof spec === "string" && SPEC.test(spec.trim());
}

/** Only known places with gullible indication; everything else falls silently away. */
export function bereinigeModellWahl(roh: unknown): ModellWahl {
  const wahl: ModellWahl = {};
  if (!roh || typeof roh !== "object" || Array.isArray(roh)) return wahl;
  for (const platz of WAHL_PLAETZE) {
    const wert = (roh as Record<string, unknown>)[platz];
    if (istModellSpec(wert)) wahl[platz] = wert.trim();
  }
  return wahl;
}

let aktuell: ModellWahl = {};

export function setzeModellWahl(wahl: unknown): void {
  aktuell = Object.freeze(bereinigeModellWahl(wahl)) as ModellWahl;
}

export function modellWahlJetzt(): ModellWahl {
  return aktuell;
}
