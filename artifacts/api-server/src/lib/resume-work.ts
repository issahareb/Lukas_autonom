// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * An agent who writes "I haven't found the cause yet, the next thing I should check X" and then
 * finishes the move is not autonomous: the operator has to type "go ahead". If a final answer sounds
 * like this, the model gets a hint and continues working on the same train — at least twice so that
 * it won't circle.
 */
const UNFINISHED: RegExp[] = [
  /\b(noch nicht|nicht) (gefunden|geklärt|herausgefunden|gelöst|behoben|feststellen|verlässlich feststellen)\b/i,
  /\bich (sollte|müsste|werde|würde|muss) (jetzt|nun|als nächstes|als nächstes noch|noch) \S+/i,
  /\bals nächst(es|en schritt)\b/i,
  /\bsoll ich (weitermachen|fortfahren|weitersuchen|weiter suchen|loslegen|das (jetzt )?(machen|übernehmen|prüfen))\b/i,
  /\bals ziel (gesetzt|vorgenommen|angelegt)\b/i,
  /\b(melde|meld) mich (gleich|später|sobald|wieder)\b/i,
];

const MAX_NEXT_HINTS = 2;

function worksUnfinished(text: string | null | undefined): boolean {
  const t = String(text ?? "");
  return t.trim().length > 0 && UNFINISHED.some((r) => r.test(t));
}

const NEXT_HINT =
  "Du hast den Auftrag noch nicht erledigt, aber selbst nächste Schritte genannt oder angekündigt. " +
  "Führe sie JETZT mit deinen Werkzeugen aus, statt den Zug zu beenden, etwas als Ziel abzulegen oder um Erlaubnis zu fragen. " +
  "Beende erst, wenn (a) der Auftrag erledigt ist, (b) eine Freigabe oder Entscheidung deines Betreibers wirklich nötig ist (dann frage_betreiber), " +
  "oder (c) mehrere echte Ansätze gescheitert sind — dann berichte konkret, was du geprüft und gefunden hast und was genau fehlt.";

// Preserve the existing module API for consumers.
export { MAX_NEXT_HINTS as MAX_WEITER_HINWEISE };
export { worksUnfinished as wirktUnfertig };
export { NEXT_HINT as WEITER_HINWEIS };
