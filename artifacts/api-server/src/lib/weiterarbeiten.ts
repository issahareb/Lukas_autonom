// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Nicht mittendrin aufhoeren.
 *
 * Ein Agent, der "Ich habe die Ursache noch nicht gefunden, als Naechstes
 * sollte ich X pruefen" schreibt und dann den Zug beendet, ist nicht autonom:
 * der Betreiber muss "mach weiter" tippen. Klingt eine Endantwort so, bekommt
 * das Modell einen Hinweis und arbeitet im selben Zug weiter — hoechstens
 * zweimal, damit es kein Kreisen wird. Echte Rueckfragen laufen ueber
 * frage_betreiber und bleiben davon unberuehrt.
 */
const UNFERTIG: RegExp[] = [
  /\b(noch nicht|nicht) (gefunden|geklärt|herausgefunden|gelöst|behoben|feststellen|verlässlich feststellen)\b/i,
  /\bich (sollte|müsste|werde|würde|muss) (jetzt|nun|als nächstes|als nächstes noch|noch) \S+/i,
  /\bals nächst(es|en schritt)\b/i,
  /\bsoll ich (weitermachen|fortfahren|weitersuchen|weiter suchen|loslegen|das (jetzt )?(machen|übernehmen|prüfen))\b/i,
  /\bals ziel (gesetzt|vorgenommen|angelegt)\b/i,
  /\b(melde|meld) mich (gleich|später|sobald|wieder)\b/i,
];

export const MAX_WEITER_HINWEISE = 2;

export function wirktUnfertig(text: string | null | undefined): boolean {
  const t = String(text ?? "");
  return t.trim().length > 0 && UNFERTIG.some((r) => r.test(t));
}

export const WEITER_HINWEIS =
  "Du hast den Auftrag noch nicht erledigt, aber selbst nächste Schritte genannt oder angekündigt. " +
  "Führe sie JETZT mit deinen Werkzeugen aus, statt den Zug zu beenden, etwas als Ziel abzulegen oder um Erlaubnis zu fragen. " +
  "Beende erst, wenn (a) der Auftrag erledigt ist, (b) eine Freigabe oder Entscheidung deines Betreibers wirklich nötig ist (dann frage_betreiber), " +
  "oder (c) mehrere echte Ansätze gescheitert sind — dann berichte konkret, was du geprüft und gefunden hast und was genau fehlt.";
