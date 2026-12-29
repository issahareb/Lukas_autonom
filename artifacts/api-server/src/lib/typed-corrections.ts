// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What the operator corrects in the chat itself, without pressing thumbs down: "zu lang", "ab jetzt
 * bitte auf Deutsch", "das stimmt nicht, der Termin ist am 5.". Read only from the message they
 * typed, without a model call. Text from a web page, mail or tool never reaches this function, so a
 * foreign text cannot teach Lukas a rule. Cautious on purpose: a missed correction can be repeated,
 * a wrong one would shape every later answer.
 */
export type TypedCorrection = { note: string; mode: "recent" | "topic" };

const LEAD = "(?:(?:nein|nee|ne|hey|lukas|also|und|aber|ok(?:ay)?|bitte|mann|no|and|but|please)[ ,:]+)*";
const start = (pattern: string) => new RegExp(`^${LEAD}(?:${pattern})(?![\\p{L}\\p{N}])`, "iu");

// A rule for the future, said about how Lukas works or answers.
const STANDING = start("ab (?:jetzt|sofort|heute|nun)|von nun an|in zukunft|künftig|zukünftig|grundsätzlich|nie wieder|from now on|going forward|in (?:the )?future|never again");
// "In Zukunft wird alles teurer" is a remark, "in Zukunft bitte kürzer" is a wish.
const DIRECTIVE = /(?:^|[^\p{L}])(?:bitte|immer|nie|niemals|nur|kein\p{L}*|ohne|weniger|kürzer|zuerst|antwort\p{L}*|schreib\p{L}*|nenn\p{L}*|frag\p{L}*|erklär\p{L}*|zeig\p{L}*|benutz\p{L}*|nutz\p{L}*|verwend\p{L}*|sag|gib|mach|please|always|never|only|no|without|don't|shorter|first|start|answer|reply|write|ask|explain|show|use|call|tell|give)(?!\p{L})/iu;
const REMARK = /(?:zukunft|jetzt|sofort|heute|nun an|nun|künftig|grundsätzlich|now on|going forward|future),? (?:(?:the )?\p{L}+ (?:will|is|are)|wird|werden|kommt|kommen|ist|sind|finde|habe|hat|haben|will|wollen|gibt|geht|kann|muss|gilt|I|we|ich|wir|er|sie|es)(?!\p{L})/iu;
const ALWAYS = start("(?:antworte|schreib(?:e)?|sprich|rede|nenn(?:e)?|frag(?:e)?|erklär(?:e)?|zeig(?:e)?|verwende|benutz(?:e)?|nutz(?:e)?|nimm|answer|reply|write|speak|call|ask|explain|show|use)(?: (?:mir|mich|mit mir|me|to me))? (?:bitte |please )?(?:immer|nie|niemals|nur noch|always|never)|(?:always|never) (?:answer|reply|write|speak|call|ask|explain|show|use)");
// The form of the last answer: length, tone, language.
const TOO = "(?:lang|kurz|ausführlich|knapp|förmlich|steif|locker|kompliziert|technisch|allgemein|oberflächlich|ungenau|viel text|long|short|wordy|formal|casual|complicated|technical|vague|generic|much text)";
const FORM = start(`(?:(?:das|dies|die antwort|deine antwort(?:en)?|dein text|du bist|du schreibst|du antwortest|es) (?:(?:ist|war|sind|waren) )?(?:mir )?)?(?:(?:immer noch|schon wieder|wieder|viel|etwas) )*zu ${TOO}|(?:(?:that|this|it|your (?:answer|reply)|your (?:answers|replies)) (?:is|was|are|were) |that'?s |you(?: are|'re) )?(?:(?:still|again|way|far|a bit) )*too ${TOO}`);
const MANNER = start("(?:antworte|schreib(?:e)?|sprich|rede)(?: (?:mir|mit mir))?(?: (?:bitte|doch|mal|einfach|jetzt))* (?:auf (?:deutsch|englisch)|kürzer|knapper|einfacher|lockerer|ausführlicher|genauer|weniger förmlich|nicht so \\p{L}+|ohne (?:emojis?|floskeln|fachbegriffe|überschriften|aufzählungen))|fass dich (?:bitte )?(?:kurz|kürzer)|(?:keine|weniger) (?:emojis?|floskeln|fachbegriffe)|(?:duz|siez)(?:e)? mich|(?:answer|reply|write|speak)(?: (?:to me|me))? (?:in (?:german|english)|shorter|more briefly|less formally|without (?:emojis?|jargon|headings|bullet points))|(?:keep it|be) (?:short|shorter|brief|briefer)|(?:no|fewer) (?:emojis?|filler|jargon)");
// A wrong fact. Useful only with the right one next to it, and only for that topic.
const WRONG = start("(?:das|dies|die antwort|deine antwort|es) (?:stimmt (?:so )?(?:nicht|nicht ganz)|(?:ist|war) (?:so )?(?:falsch|nicht (?:richtig|korrekt)))|stimmt nicht|falsch|(?:that|this|it|your answer)(?:'s| is| was) (?:wrong|incorrect|not (?:right|correct|true))|that isn'?t (?:right|correct|true)|wrong|incorrect");

// A repeating task is a standing order, not a rule for answers.
const SCHEDULE = /(?:^|[^\p{L}])(?:jede[nrsm]?|täglich|wöchentlich|monatlich|stündlich|morgens|abends|(?:mon|diens|donners|frei|sams|sonn)tags|mittwochs|every|daily|weekly|monthly|hourly)(?!\p{L})/iu;
const MAX_NOTE = 300;

function sentences(text: string): string[] {
  // Keep "z. B." and "49.90" together: split only before a new word that starts a sentence.
  return text.split(/(?<=[.!?…])\s+(?=[\p{Lu}\p{N}"„“])|\n+/u).map((part) => part.trim()).filter(Boolean);
}

export function typedCorrection(message: string): TypedCorrection | null {
  const text = message.normalize("NFC").replace(/[’‘´]/g, "'").trim();
  // Pasted material often contains instructions that are not meant for Lukas.
  if (!text || text.length > 400 || (text.match(/\n/g)?.length ?? 0) > 1 || /```|^>|["„“”«»]|:\s*$/mu.test(text)) return null;
  const parts = sentences(text);
  for (let i = 0; i < parts.length && i < 4; i++) {
    const part = parts[i]!;
    if (part.length > MAX_NOTE || part.endsWith("?")) continue;
    const words = part.split(/\s+/).length;
    if (STANDING.test(part) || ALWAYS.test(part)) {
      if (words >= 3 && !SCHEDULE.test(part) && DIRECTIVE.test(part) && !REMARK.test(part)) return { note: part, mode: "recent" };
      continue;
    }
    if (words <= 14 && (FORM.test(part) || MANNER.test(part))) return { note: part, mode: "recent" };
    if (WRONG.test(part)) {
      const next = parts[i + 1];
      const whole = words < 6 && next && !next.endsWith("?") ? `${part} ${next}` : part;
      if (whole.split(/\s+/).length >= 6 && whole.length <= MAX_NOTE) return { note: whole, mode: "topic" };
    }
  }
  return null;
}
