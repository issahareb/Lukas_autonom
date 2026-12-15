/*
 * Ablage fuer gekuerzte Werkzeug-Ergebnisse ("Ergebnis per Referenz").
 *
 * verdichten.ts kuerzt alte, lange Ergebnisse auf Anfang und Ende. Bisher
 * musste Lukas fuer den Rest das Werkzeug erneut aufrufen — das kostet einen
 * zweiten Abruf, und eine Webseite kann inzwischen anders aussehen. Jetzt
 * liegt der volle Text hier unter einer kurzen Referenz, und lies_ergebnis
 * holt genau den Ausschnitt, der gebraucht wird.
 *
 * Die Referenz ist ein Hash des Textes: dieselbe Kuerzung in der naechsten
 * Runde ergibt dieselbe Referenz (stabiler Prompt-Praefix, kein Doppel).
 * Nur im Prozess, 30 Minuten, hoechstens 100 Texte — es ist ein Arbeitsplatz,
 * kein Archiv; der Rohverlauf steht ohnehin in der Datenbank.
 */
import { createHash } from "node:crypto";

const TTL_MS = 30 * 60_000;
const MAX = 100;
const ablage = new Map<string, { text: string; bis: number }>();

export function legeAb(text: string, jetzt = Date.now()): string {
  const ref = "e" + createHash("sha1").update(text).digest("hex").slice(0, 10);
  ablage.delete(ref);
  ablage.set(ref, { text, bis: jetzt + TTL_MS });
  while (ablage.size > MAX) ablage.delete(ablage.keys().next().value as string);
  return ref;
}

export function liesAusschnitt(ref: unknown, offset: unknown, laenge: unknown, jetzt = Date.now()): string {
  const e = ablage.get(String(ref ?? ""));
  if (!e || e.bis <= jetzt) return `Referenz ${String(ref)} ist nicht (mehr) da. Ruf das ursprüngliche Werkzeug erneut auf.`;
  const von = Math.max(0, Math.floor(Number(offset) || 0));
  const n = Math.min(8000, Math.max(200, Math.floor(Number(laenge) || 4000)));
  const teil = e.text.slice(von, von + n);
  const bis = von + teil.length;
  return `[${ref} Zeichen ${von}–${bis} von ${e.text.length}${bis < e.text.length ? `; weiter mit offset ${bis}` : "; Ende"}]\n${teil}`;
}
