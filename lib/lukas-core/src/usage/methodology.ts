// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { usageMethodologyMessages as localizedCopy } from "../locales/de.ts";
/** No model call and no prompt text is persisted by this classifier. Labels are descriptive, never a proof of equal difficulty. */
export const MEASUREMENT_VERSION = 2;
export function measurementRevision(): string | null {
  return process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.LUKAS_BUILD_REVISION ?? null;
}
export function typeOfTask(text: string, profile?: string): string {
  if (profile === 'code' || /\b(code|coding|repository|github|refactor|typescript|javascript|python|bug|build|deploy|skript|implementier\w*)\b/i.test(text)) return 'coding';
  if (/\b(seo|suchanfragen|impressionen|search console|sichtbarkeit|analytics|aufrufzahlen|kennzahlen)\b/i.test(text)) return 'analyse';
  if (/\b(text|entwurf|angebot|anschreiben|email|e-mail|schreib\w*)\b/i.test(text)) return 'entwurf';
  if (/\b(recherch\w*|vergleich\w*|quelle\w*|such\w*)\b/i.test(text)) return 'recherche';
  return 'allgemein';
}
export type CaseStudy = { serie: string; fall: string; abnahme: string };
export function checkCaseStudy(value: unknown): CaseStudy | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError(localizedCopy.checkCaseStudyInvalidCaseStudy);
  const v = value as Record<string, unknown>;
  if (![v.serie, v.fall].every(x => typeof x === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(x)) ||
      typeof v.abnahme !== 'string' || !v.abnahme.trim() || v.abnahme.length > 2000) throw new RangeError(localizedCopy.checkCaseStudyCaseStudyRequiresSeriesCase);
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
export function usageReceipt(value: unknown): Record<string, unknown> | undefined {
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
export const METHODOLOGY = {
  version: MEASUREMENT_VERSION,
  einheit: localizedCopy.einheitMethodologyProviderReportedTokensCacheCategories,
  aufteilung: localizedCopy.aufteilungMethodologyChannelTaskTypeOrderModel,
  abnahme: localizedCopy.abnahmeMethodologySuccessOnlyAfterSeparateAcceptance,
  vergleich: localizedCopy.vergleichMethodologySameSerieFallIdAcceptance,
  grenzen: [localizedCopy.grenzenMethodologyNoInvoiceReconciliationNoEuro, localizedCopy.grenzenMethodologyLiveVoiceReportedSecondsSeparately, localizedCopy.grenzenMethodologyDirectVpsPythonCallsNot, localizedCopy.grenzenMethodologySdkInternalRepetitionsWithoutProvider],
};

// Preserve the existing module API for consumers.
export { MEASUREMENT_VERSION as MESSVERSION };
export { typeOfTask as aufgabenart };
export type { CaseStudy as Fallstudie };
export { checkCaseStudy as pruefeFallstudie };
export { usageReceipt as usageBeleg };
export { METHODOLOGY as METHODIK };

export { measurementRevision as messRevision };
