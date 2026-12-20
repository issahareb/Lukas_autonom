// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** No model call and no prompt text is persisted by this classifier. Labels are descriptive, never a proof of equal difficulty. */
const MEASUREMENT_VERSION = 2;
export function messRevision(): string | null {
  return process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.LUKAS_BUILD_REVISION ?? null;
}
function typeOfTask(text: string, profile?: string): string {
  if (profile === 'code' || /\b(code|coding|repository|github|refactor|typescript|javascript|python|bug|build|deploy|skript|implementier\w*)\b/i.test(text)) return 'coding';
  if (/\b(seo|suchanfragen|impressionen|search console|sichtbarkeit|analytics|aufrufzahlen|kennzahlen)\b/i.test(text)) return 'analyse';
  if (/\b(text|entwurf|angebot|anschreiben|email|e-mail|schreib\w*)\b/i.test(text)) return 'entwurf';
  if (/\b(recherch\w*|vergleich\w*|quelle\w*|such\w*)\b/i.test(text)) return 'recherche';
  return 'allgemein';
}
type CaseStudy = { serie: string; fall: string; abnahme: string };
function checkCaseStudy(value: unknown): CaseStudy | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError('Ungültige Fallstudie.');
  const v = value as Record<string, unknown>;
  if (![v.serie, v.fall].every(x => typeof x === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(x)) ||
      typeof v.abnahme !== 'string' || !v.abnahme.trim() || v.abnahme.length > 2000) throw new RangeError('Fallstudie benötigt serie, fall und ein Abnahmekriterium.');
  return { serie: v.serie as string, fall: v.fall as string, abnahme: v.abnahme.trim() };
}
// Accept numeric usage counters only. A provider can return arbitrary keys
// (including identifiers) even when all of the values happen to be numbers.
const counters = new Set([
  'input_tokens', 'output_tokens', 'prompt_tokens', 'completion_tokens', 'total_tokens',
  'inputTokens', 'outputTokens', 'totalTokens', 'inputTokenCount', 'outputTokenCount',
  'cache_read_input_tokens', 'cache_creation_input_tokens', 'cache_write_input_tokens',
  'cacheReadInputTokens', 'cacheWriteInputTokens', 'cacheReadInputTokenCount', 'cacheWriteInputTokenCount',
  'cached_tokens', 'cache_creation_tokens', 'cache_write_tokens', 'reasoning_tokens',
  'ephemeral_1h_input_tokens', 'ephemeral_5m_input_tokens', 'audio_tokens', 'text_tokens', 'image_tokens',
  'accepted_prediction_tokens', 'rejected_prediction_tokens', 'web_search_requests', 'web_fetch_requests',
  'audio_prompt_tokens', 'audio_completion_tokens', 'reasoningTokens', 'video_tokens', 'num_media_prompt_tokens',
]);
const amounts = new Set([
  'cost', 'cost_usd', 'upstream_inference_cost', 'upstream_inference_prompt_cost',
  'upstream_inference_completions_cost',
]);
const detailGroups = new Set([
  'prompt_tokens_details', 'completion_tokens_details', 'input_tokens_details', 'output_tokens_details',
  'cost_details', 'cache_creation', 'server_tool_use',
]);

/** Only retain the supported top-level fields and one layer of provider details. */
function usageReceipt(value: unknown): Record<string, unknown> | undefined {
  function pick(input: unknown, nested: boolean): Record<string, unknown> | undefined {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
    const out: Record<string, unknown> = {};
    for (const [key, count] of Object.entries(input)) {
      if (!nested && detailGroups.has(key)) {
        const group = pick(count, true);
        if (group && Object.keys(group).length) out[key] = group;
      } else if (typeof count === 'number' && Number.isFinite(count) && count >= 0 &&
          ((counters.has(key) && Number.isSafeInteger(count)) || amounts.has(key))) {
        out[key] = count;
      }
    }
    return out;
  }
  return pick(value, false);
}
const METHODOLOGY = {
  version: MEASUREMENT_VERSION,
  einheit: 'Provider-gemeldete Tokens. Cache-Kategorien disjunkt. Reasoning ist Teil der Ausgabe, kein zusätzlicher Verbrauch.',
  aufteilung: 'Kanal, Aufgabenart, Auftrag, Modell, Phase, Unterauftrag. Kontextanteile in Zeichen, keine erfundenen Tokenanteile.',
  abnahme: 'Antwort erstellt ist kein Erfolg. Erfolg nur nach gesonderter Abnahme mit Beleg; Kosten fehlgeschlagener Versuche bleiben enthalten.',
  vergleich: 'Gleiche Serie/Fall-ID, Abnahmekriterium, Aufgabenart und Kanal. Vollständige geschlossene UTC-Tage; aktuelle Zeiträume gesondert. Keine kausale Aussage aus bloßen Wochensummen.',
  grenzen: ['Kein Rechnungsabgleich und keine Eurokosten ohne belegte Tarife.', 'Live-Sprache: gemeldete Sekunden separat. Audio-Transkription, Telnyx und ElevenLabs sind nicht vollständig in Texttokens enthalten.', 'Direkte VPS-Python-Aufrufe haben keinen zentralen Tokenbeleg. Deshalb keine Behauptung einer vollständigen Gesamt-Abdeckung.', 'SDK-interne Wiederholungen ohne Providerbeleg sind nicht einzeln auflösbar. Abgebrochene Streams können bezahlte Tokens ohne Nutzungsbeleg haben.'],
};

// Preserve the existing module API for consumers.
export { MEASUREMENT_VERSION as MESSVERSION };
export { typeOfTask as aufgabenart };
export type { CaseStudy as Fallstudie };
export { checkCaseStudy as pruefeFallstudie };
export { usageReceipt as usageBeleg };
export { METHODOLOGY as METHODIK };
