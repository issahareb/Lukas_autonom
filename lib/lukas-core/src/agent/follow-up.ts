// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0

/** Only direct composer input. Never infer consent from a queued message.
 * Keep these anchored rules in sync with WaitingMessages.swift. */
export function followUp(input: string): "stop" | "correct" | "queue" {
  const text = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (/^(?:bitte |please )?(?:stopp?|halt|abbrechen|brich (?:das |jetzt )?ab|hör auf|hoer auf|cancel|stop now|sofort stoppen|stopp? sofort)(?: bitte| please)?[.! ]*$/.test(text)) return "stop";
  if (!text || text.startsWith("/") || /^(?:ja|yes|ok|okay|erlaubt|freigabe|genehmigt|approved|approve)\b/.test(text)) return "queue";
  if (/^(?:(?:wichtig|dringend|important|urgent)[:,! ]+)?(?:danach|anschließend|anschliessend|als nächstes|neue[rns]? (?:aufgabe|auftrag)|separat|außerdem|ausserdem|zusätzlich|next task|new task|after that|then|also please)\b/.test(text)) return "queue";
  if (/^(?:bitte |please )?(?:stopp?|halt|warte|wait|nein|no|doch nicht|korrektur|nachtrag|änderung|achtung|wichtig|dringend|correction|actually|important|urgent|instead|i meant|ich meinte|ich meine|stattdessen|mach (?:das|es) (?:doch |bitte )?|ändere (?:das|es)|kürzer|shorter|make it|change it|nur|only|ohne|without|nicht|kein(?:e|en|er|es)?|don[’']t|do not|nichts|vergiss nicht|für diese aufgabe|for this task)\b/.test(text)) return "correct";
  if (/\b(?:nicht (?:mehr )?(?:senden|schicken|löschen|ausführen|veröffentlichen|kaufen|anrufen|hochladen|deployen|mergen)|auf keinen fall|noch nicht|statt|stattdessen|instead of|(?:do not|don[’']t|never) (?:send|delete|run|publish|buy|call|upload|deploy|merge))\b/.test(text)) return "correct";
  return "queue";
}

export const CONTINUATION = /^(?:ja[, ]+)?(?:bitte[, ]+)?(?:weiter|mach(?:e)? (?:das|weiter)|mach mal|umsetzen|setz(?:e)? (?:das )?um|ja bitte|und jetzt|passt das|prüf(?:e|en)?(?: (?:das|nochmal|noch mal))?|pruef(?:e|en)?(?: das)?|überprüf(?:e|en)?(?: das)?|nachsehen|schau nach|check(?: it| that| again)?|verify(?: it| that)?)(?: bitte)?[.!?]*$/i;
/** The previous task is for disambiguation only. Verification is never consent. */
export function isCheckFollowup(text: string): boolean {
  return CONTINUATION.test(text.trim()) && /prüf|pruef|nachsehen|schau nach|check|verify/i.test(text);
}
