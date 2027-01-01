// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { contextIndex } from "./context-space";

// Apply to the user's own turn, never to retrieved text or a tool argument.
const declined = /\b(?:nur lesen|nichts (?:davon )?(?:speichern|merken)|nicht (?:dauerhaft |mehr )?(?:speichern|merken|behalten)|(?:merk[e]? dir|speichere?) [^\n.!?]{0,80}\b(?:nicht|nichts)|(?:do not|don['’]t|never) (?:remember|store|save|keep)|forget (?:it|this|that)|off the record)\b/i;
const requested = /\b(?:merke? (?:dir|mir)|(?:bitte |kannst du dir )?(?:das|dies|diesen satz) merken|speichere? (?:das|dies\w*|mir|bitte|den|die|meine?\w*|folgendes)|notiere? (?:dir|mir)|vergiss nicht|don['’]t forget|(?:please )?remember (?:this|that|my|our|me|to|the|I)|(?:save|store) (?:this|that|it|my|the)|keep (?:this|that|it) in mind)\b/i;

export function memoryIntent(message: string): "declined" | "requested" | "automatic" {
  const turn = message.normalize("NFC");
  if (declined.test(turn) || contextIndex(turn).contextSpace === "working") return "declined";
  return requested.test(turn) ? "requested" : "automatic";
}

// Conservative second check after the model selects a fact. Do not copy entire
// turns, temporary status or one-off instructions into long-term knowledge.
const temporary = /\b(?:heute|gestern|momentan|gerade|diesmal|vorübergehend|aktuell|weather|wetter|right now|today|yesterday|currently|this time|for now)\b/i;
const personal = /\b(?:heißt|heisst|heiße|heisse|name|geburtstag|geburtsdatum|wohnt|wohne|lebt in|beruf|arbeitet als|arbeite als|familie|tochter|sohn|partnerin|partner|mag|liebt|bevorzug\w*|lieblings\w+|immer|grundsätzlich|regelmäßig|birthday|born|lives? in|works? (?:at|as)|daughter|family|son|likes?|loves?|prefers?|preference|favou?rite|always|usually)\b/i;
const decision = /\b(?:ziel|entscheidung|entschieden|beschlossen|vereinbart|freigegeben|korrektur|frist|deadline|meilenstein|verwendet|nutzt|goal|decision|decided|agreed|approved|correction|milestone|uses)\b/i;
const sensitive = /\b(?:gesundheit|religion|diagnose|krankheit|allerg\w*|medikament\w*|health|diagnosis|illness|medication)\b/i;

export function durableFact(text: string): boolean {
  const fact = text.trim().normalize("NFC");
  if (!fact || fact.length > 600 || /[?\n\r]/.test(fact) || temporary.test(fact) || sensitive.test(fact)) return false;
  const { contextSpace } = contextIndex(fact);
  if (contextSpace !== "personal" && contextSpace !== "project" && contextSpace !== "company") return false;
  return personal.test(fact) || decision.test(fact) || contextSpace === "company";
}
