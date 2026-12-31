// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Language } from "./texts";

// A memory can select a wording preference, never supply instruction text. Only recognise
// standalone statements. A quote, a customer brief or an arbitrary suffix is not a setting.
const choices = [
  ["length", /^(?:kurze antworten|kurz und knapp|antworte kurz|fass dich kurz|kurz antworten|short (?:answers|replies)|concise answers|keep it short)$/, "Kurz und direkt.", "Keep it brief."],
  ["length", /^(?:ausführliche antworten|antworte ausführlich|ausführlich antworten|detailed (?:answers|replies)|explain in detail)$/, "Erkläre ausführlich, wenn es hilft.", "Give detail where useful."],
  ["tone", /^(?:lockere[rn]? (?:ton|sprache|antworten)|schreib locker|antworte locker|casual (?:tone|replies)|keep it casual)$/, "Schreib locker.", "Use a casual tone."],
  ["tone", /^(?:sachliche[rn]? (?:ton|sprache|antworten)|antworte sachlich|schreib sachlich|formelle[rn]? (?:ton|sprache|antworten)|formal tone|professional tone)$/, "Schreib sachlich.", "Use a professional tone."],
  ["address", /^(?:duzen|duze? mich|geduzt werden|die du-form)$/, "Duze mich.", "Use informal address in German."],
  ["address", /^(?:siezen|sieze? mich|gesiezt werden|die sie-form)$/, "Sieze mich.", "Use formal address in German."],
  ["emoji", /^(?:keine emojis?(?: mehr)?|ohne emojis?|keine emojis? verwenden|verzichte auf emojis?|no emojis?|no more emojis?|avoid emojis?|do not use emojis?|don't use emojis?)$/, "Keine Emojis.", "No emojis."],
  ["emoji", /^(?:emojis?|wenige? emojis?|sparsam emojis? (?:nutzen|verwenden)|gelegentlich emojis?|occasional emojis?|use emojis? sparingly)$/, "Gelegentlich ein Emoji.", "An occasional emoji is welcome."],
  ["humour", /^(?:trockene[nr]? humor|dry humo[u]?r)$/, "Trockener Humor ist willkommen.", "Dry humour is welcome."],
  ["humour", /^(?:keine witze|keinen humor|ohne humor|no jokes|no humo[u]?r)$/, "Lass Witze weg.", "Skip jokes."],
] as const;

const lead = /^(?:(?:ich (?:mag|möchte|bevorzuge)|(?:(?:der nutzer|die nutzerin|die person|user) )?(?:mag|möchte|bevorzugt)|i (?:prefer|like|want)|(?:(?:the )?user )?(?:prefers|likes)) )?(?:bitte |please )?/;

/** Only the calling account's facts, sorted oldest first. Recompute on each turn so that
 * forgetting or correcting a preference takes effect without a second profile or a cache. */
export function conversationStyle(facts: readonly { text: string }[], language: Language): string {
  const style = new Map<string, string>();
  for (const { text } of facts) {
    if (text.length > 140) continue;
    const phrase = text.trim().toLowerCase().replace(/\s+/gu, " ").replace(/[.!]$/, "").replace(lead, "");
    for (const [key, pattern, de, en] of choices) {
      if (pattern.test(phrase)) {
        style.set(key, language === "de" ? de : en);
        break;
      }
    }
  }
  return style.size ? (language === "de" ? "Gesprächsstil, sofern heute passend: " : "Conversation preferences where appropriate: ") + [...style.values()].join(" ") : "";
}
