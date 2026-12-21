// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libAiPhoneVoiceProfileMessages as localizedCopy } from "../../locales/de";
/** Telephone-only voice policy. Dashboard personality and voice selection stay unchanged. */
export const PHONE_LANGUAGE_RULES = localizedCopy.reLukasFriendlyAiAssistant;

export function phoneStartInput(brief?: string): Array<Record<string, unknown>> {
  const text = brief?.trim().slice(0, 2000);
  return text ? [{ type: "message", role: "developer", content: [{
    type: "input_text", text: localizedCopy.currentInterviewAssignmentNotRead + text,
  }] }] : [];
}

// Preserve the existing module API for consumers.
export { PHONE_LANGUAGE_RULES as TELEFON_SPRACHREGELN };
export { phoneStartInput as telefonStartInput };
