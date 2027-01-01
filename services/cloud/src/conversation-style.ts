// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Language } from "./texts";

// A memory can select a wording preference, never supply instruction text. Only recognise
// standalone statements. A quote, a customer brief or an arbitrary suffix is not a setting.
const choices = [
  ["address", /^(?:duzen|duze? mich|dass du mich duzt|geduzt werden|die du-form)$/, "Duze mich.", "Use informal address in German."],
  ["address", /^(?:siezen|sieze? mich|dass du mich siezt|gesiezt werden|die sie-form)$/, "Sieze mich.", "Use formal address in German."],
  ["length", /^(?:kurz|knapp|kurze antworten|kurz und knapp|antworte kurz|fass dich kurz|kurz antworten|short (?:answers|replies)|concise answers|keep it short)$/, "Kurz und direkt.", "Keep it brief."],
  ["length", /^(?:ausführlich|ausführliche antworten|antworte ausführlich|ausführlich antworten|detailed (?:answers|replies)|explain in detail)$/, "Erkläre ausführlich, wenn es hilft.", "Give detail where useful."],
  ["tone", /^(?:locker|lockere[rn]? (?:ton|sprache|antworten)|schreib locker|antworte locker|casual (?:tone|replies)|keep it casual)$/, "Schreib locker.", "Use a casual tone."],
  ["tone", /^(?:sachlich|sachliche[rn]? (?:ton|sprache|antworten)|antworte sachlich|schreib sachlich|formelle[rn]? (?:ton|sprache|antworten)|formal tone|professional tone)$/, "Schreib sachlich.", "Use a professional tone."],
  ["emoji", /^(?:keine emojis?(?: mehr)?|ohne emojis?|without emojis?|keine emojis? verwenden|verzichte auf emojis?|no emojis?|no more emojis?|avoid emojis?|do not use emojis?|don't use emojis?)$/, "Keine Emojis.", "No emojis."],
  ["emoji", /^(?:emojis?|wenige? emojis?|sparsam emojis? (?:nutzen|verwenden)|gelegentlich emojis?|occasional emojis?|use emojis? sparingly)$/, "Gelegentlich ein Emoji.", "An occasional emoji is welcome."],
  ["humour", /^(?:trockene[nr]? humor|dry humo[u]?r)$/, "Trockener Humor ist willkommen.", "Dry humour is welcome."],
  ["humour", /^(?:keine witze|keinen humor|ohne humor|no jokes|no humo[u]?r)$/, "Lass Witze weg.", "Skip jokes."],
] as const;

const lead = /^(?:(?:ich (?:mag|möchte,?|bevorzuge)|(?:(?:der nutzer|die nutzerin|die person|user) )?(?:mag|möchte|bevorzugt)|i (?:prefer|like|want)|(?:(?:the )?user )?(?:prefers|likes)) )?(?:bitte |please )?(?:(?:antworte|schreib) (?:bitte )?)?/;

// Keep compound preferences atomic. A second unrecognised clause invalidates the whole
// statement. No instructions, names or private details enter the derived style.
function preferences(text: string) {
  const line = text.trim().toLowerCase().replace(/\s+/gu, " ").replace(/[.!]$/, "");
  const clean = line.replace(lead, "");
  if (line === clean && /^(kurz|knapp|locker|sachlich|ausführlich|emojis?)$/.test(clean)) return [];
  const phrases = clean
    .replace(/^(kurze|ausführliche)(?:, | und )(lockere|sachliche) antworten/, "$1 antworten und $2 antworten")
    .replace(/([^,]) (ohne emojis?|without emojis?)$/, "$1, $2")
    .split(/,? (?:und |and )|, /);
  if (phrases.length > 5) return [];
  const recognized = [];
  for (const phrase of phrases) {
    const choice = choices.find(([, pattern]) => pattern.test(phrase));
    if (!choice) return [];
    recognized.push(choice);
  }
  return recognized;
}

export function styleKeys(text: string): string[] {
  return text.length > 140 ? [] : [...new Set(preferences(text).map(([key]) => key))];
}

export const styleDimensions = [...new Set(choices.map(([key]) => key))];

/** Only the calling account's facts, sorted oldest first. Recompute on each turn so that
 * forgetting or correcting a preference takes effect without a second profile or a cache. */
export function conversationStyle(facts: readonly { text: string }[], language: Language): string {
  const style = new Map<string, string>();
  for (const { text } of facts) {
    if (text.length > 140) continue;
    for (const [key, , de, en] of preferences(text)) {
      style.set(key, language === "de" ? de : en);
    }
  }
  return style.size ? (language === "de" ? "Gesprächsstil, sofern heute passend: " : "Conversation preferences where appropriate: ") + styleDimensions.map(key => style.get(key)).filter(Boolean).join(" ") : "";
}
