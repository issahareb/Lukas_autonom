// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// A match asks for review before using ordinary chat. These are word
// prefixes to cover common inflections as well as compound nouns.
const needsReview = [
  /^(?:send|schick|verschick|versend|mail|anruf|ruf|call|sms|whatsapp|post|publish|veröffent)/u,
  /^(?:lösch|delete|upload|download|speicher|save|öffne|open|install|kauf|buy|bestell|buch|book|starte|run|execute)/u,
  /^(?:recherch|such|search|browse|google|prüf|check(?!list)|deploy|erinner|remind|schedule|termin|kalender|calendar)/u,
  /^(?:datei|file|anhang|anhäng|attach|pdf|bild|image|video|audio|browser|tool|plugin|freigab|approv)/u,
  /^(?:passwor|secret|geheim|vertraulich|confidential|konto|iban|kundendaten|zugangsdaten|benutzername|credentials|schlüssel|token)/u,
  /^(?:aktuell|heute|gestern|neuest|latest|today|current|vorher|bisher|obig|previous|earlier|verlauf|conversation|chat|daraus|dazu|damit|nochmal|again)/u,
  /^(?:editor|notepad|privat|intern|cloud|offline|anmeld|herunter|ausführ|aktualisiere|update|change|bearbeit|modify)/u,
  /^(?:github|commit|push|reposit|rechner|desktop|kopier|copy|drive|export|ändern|document|dokument)/u,
  /^(?:es|ihn|sie|ihm|ihnen|dies|das|mein(?:e[nrms]?)?|unser(?:e[nrms]?)?|it|its|this|that|them|my|our|above)$/u,
  /^(?:api|extern|lokal|local|abo|planmodell|ohne|avoid|never|nicht|kein|without|password|key|pin|ssh)$/u,
];

// Conservative routing hint, not an authorization or confidentiality check.
// Neither history nor tools are ever included in a plan task.
export function standalonePlanText(input: string): boolean {
  if (input.length > 32000) return false;
  const text = input.trim().normalize("NFKC").toLowerCase();
  if (
    text.length < 12 ||
    /@|https?:|www\.|[\u0000\u200b-\u200f\u202a-\u202e\u2066-\u2069]|(?:\d[\s()+-]*){7}/u.test(
      text,
    )
  )
    return false;
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.some((word) => needsReview.some((rule) => rule.test(word))))
    return false;
  const task = text.replace(/^(?:lukas[, ]+)?(?:bitte |please )?/u, "");
  if (
    /^(?:fass(?:e)? |übersetz(?:e)? |analysier(?:e)? |summari[sz]e |translate |analy[sz]e )/u.test(
      task,
    )
  )
    return /^[^:\n]{1,120}[:\n]\s*\S.{4,}/su.test(task);
  if (
    /^(?:erkläre? |explain |plane |plan |entwirf |outline |brainstorm )\S.{4,}/su.test(
      task,
    )
  )
    return true;
  return (
    /^(?:schreib(?:e)?|erstell(?:e)?|verfass(?:e)?|formuliere|write|draft|create|generate) /u.test(
      task,
    ) &&
    /(?:^|[\s-])(?:gedicht|poem|text|artikel|article|blogpost|entwurf|draft|geschichte|story|rede|speech|plan|konzept|concept|checkliste|checklist|ideen|ideas|funktion|function|beispiel|example|code|pseudocode|python|typescript|javascript|sql|anleitung|guide)\b/u.test(
      task,
    )
  );
}
