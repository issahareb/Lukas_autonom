// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libBusinessPhoneMessages as localizedCopy } from "../locales/de";
import { telefonVertrieb as phoneSales, auftraggeberName as requesterName } from "./sales";
import { profilJetzt as profileNow, mitBetreiber as withOperator } from "./operator";
import { urheberHinweis as authorHint } from "../../../../lib/lukas-core/src/author";

/*
 * Incoming calls from third-party numbers on the operator's business number. The process is the same
 * for each operator: friendly as AI, understanding requests, making a qualified request with call
 * back contact and consent, not inventing anything. What differs — company, services, prices,
 * references, pronunciation of the company name, special telephone briefings — is in the company
 * knowledge (area "telephone" and the others), not here.
 */
export async function phoneBusinessContext() {
  const { customerKnowledge } = await import("./customer-knowledge");
  const knowledge = await customerKnowledge("telefon");
  const p = profileNow();
  const who = requesterName();
  const contact = p?.kontaktEmail?.trim();
  const ersatz = contact ? localizedCopy.ersatzPhoneBusinessNameReplacement(`${contact}`) : localizedCopy.ersatzPhoneBusinessOfferThatSomeoneWillReport;
  const prompt = withOperator(localizedCopy.phoneBusinessPromptCustomsCallLanguageWarmCalm(`${who.toUpperCase()}`, `${who}`, `${who}`, `${authorHint()}`, `${ersatz}`, `${contact ? localizedCopy.alternative(`${contact}`) : ""}`, `${phoneSales(knowledge)}`));
  return { prompt, sources: [knowledge] };
}

async function phoneBusinessPrompt(): Promise<string> {
  return (await phoneBusinessContext()).prompt;
}

/** Note when the request memory is not reachable. */
function requestMemoryMissing(): string {
  const contact = profileNow()?.kontaktEmail?.trim();
  return localizedCopy.requestMemoryMissingAttentionRequestMemoryNotAvailable(`${contact ? localizedCopy.sendTo(`${contact}`) : localizedCopy.tryLater}`);
}

/** Server-provided caller ID only; never interpolate untrusted header text into instructions. */
function phoneCallbackContext(number: string): string {
  const valid = /^\+?[1-9]\d{5,14}$/.test(number);
  return valid
    ? localizedCopy.phoneCallbackContextCallNumberStatusUsableTelephone
    : localizedCopy.phoneCallbackContextCallNumberStatusNoUsable;
}

// Preserve the existing module API for consumers.
export { phoneBusinessPrompt as telefonGeschaeftPrompt };
export { requestMemoryMissing as anfragenspeicherFehlt };
export { phoneCallbackContext as telefonRueckrufKontext };
