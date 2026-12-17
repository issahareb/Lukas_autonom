// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * DYNAMISCHES KONTEXTFENSTER: klein anfangen, bei schweren Aufgaben wachsen.
 *
 * Ein festes Fenster ist immer falsch eingestellt. Klein ist billig und haelt
 * das Modell fokussiert, nimmt ihm aber bei einer langen, verwickelten Aufgabe
 * genau die alten Ausgaben, die es noch braucht. Gross ist bei den vielen
 * leichten Aufgaben teures Rauschen, das in jeder Runde neu mitgeht.
 *
 * Deshalb Stufen. Jede Aufgabe (ein Zug im Chat, eine Aufgabe im Coder)
 * beginnt auf Stufe 0. Ein Signal dafuer, dass Kontext fehlt, hebt eine Stufe
 * an — hoechstens eine pro ABSTAND Runden, damit ein einzelner Ausreisser
 * nicht gleich das Maximum bezahlt. Signale:
 *
 *   nachgelesen   das Modell holt einen gekuerzten Teil per lies_ergebnis
 *                 zurueck: die Kuerzung hat ihm etwas genommen, das es braucht
 *   fenster_voll  die harte Grenze hat ganze alte Wechsel weggeschnitten
 *   fehlrunden    zwei Runden in Folge ist jedes Werkzeug gescheitert
 *   lange_arbeit  die Aufgabe laeuft schon viele Runden
 *
 * Innerhalb einer Aufgabe sinkt die Stufe nicht: ein Schrumpfen wuerde den
 * gerade gecachten Praefix verwerfen und neu kuerzen, kostet also, statt zu
 * sparen. Nach der Aufgabe ist der Regler weg; die naechste beginnt wieder
 * klein. Das ist das "danach wieder verkleinern".
 *
 * Was eine Stufe aendert: die Grenze des ganzen Fensters (Faktor auf die
 * jeweilige Grundgrenze, gedeckelt durch LUKAS_CONTEXT_OBERGRENZE) und wie
 * viel von alten Werkzeugausgaben stehen bleibt.
 */

export const KONTEXT_SIGNALE = ["nachgelesen", "fenster_voll", "fehlrunden", "lange_arbeit"] as const;
export type KontextSignal = (typeof KONTEXT_SIGNALE)[number];

/** Was ein Modellaufruf auf der aktuellen Stufe anders macht. */
export type KontextEinstellung = {
  stufe: number;
  /** Faktor auf die Grundgrenze des Fensters (Chat 32k/60k, Coder 400k Zeichen). */
  faktor: number;
  /** So viele der juengsten Werkzeugausgaben bleiben ungekuerzt. */
  geschont: number;
  /** Erst Ausgaben ab dieser Laenge werden gekuerzt. */
  abZeichen: number;
};

export const KONTEXT_STUFEN: readonly KontextEinstellung[] = [
  { stufe: 0, faktor: 1, geschont: 2, abZeichen: 4_000 },
  { stufe: 1, faktor: 2, geschont: 6, abZeichen: 12_000 },
  { stufe: 2, faktor: 4, geschont: 12, abZeichen: 32_000 },
];

/** Mindestens so viele Runden zwischen zwei Anhebungen. */
export const ABSTAND = 5;

/** An diesen Runden gilt eine Aufgabe als lange Arbeit (einmalig, nicht jede Runde). */
export const LANGE_ARBEIT_RUNDEN: readonly number[] = [40, 80];

/** Harte Obergrenze in Zeichen, egal auf welcher Stufe (Modellfenster schuetzen). */
export function kontextObergrenze(): number {
  const wert = Number(process.env.LUKAS_CONTEXT_OBERGRENZE);
  return Number.isFinite(wert) && wert > 0 ? Math.floor(wert) : 600_000;
}

export class KontextRegler {
  private index = 0;
  private letzteAnhebung = -Infinity;
  private readonly gruende: Array<{ signal: KontextSignal; runde: number; stufe: number }> = [];

  private readonly fest: boolean;

  /** fest: bleibt auf Stufe 0 (zum Vergleich mit dem alten Verhalten). */
  constructor(fest = false) {
    this.fest = fest;
  }

  get einstellung(): KontextEinstellung {
    return KONTEXT_STUFEN[this.index];
  }

  /** Meldet ein Signal; true, wenn die Stufe dadurch gestiegen ist. */
  melde(signal: KontextSignal, runde: number): boolean {
    if (this.fest || this.index >= KONTEXT_STUFEN.length - 1) return false;
    if (runde - this.letzteAnhebung < ABSTAND) return false;
    this.index++;
    this.letzteAnhebung = runde;
    this.gruende.push({ signal, runde, stufe: this.index });
    return true;
  }

  /** Fuer Protokoll und result.json: welche Stufe, warum, ab welcher Runde. */
  bericht(): { stufe: number; anhebungen: Array<{ signal: KontextSignal; runde: number; stufe: number }> } {
    return { stufe: this.index, anhebungen: [...this.gruende] };
  }
}

/**
 * Leitet die Signale einer Runde ab: was das Modell aufgerufen hat, ob die
 * harte Grenze gekuerzt hat, wie viele Runden in Folge gescheitert sind.
 */
export function kontextSignaleDerRunde(r: {
  runde: number;
  werkzeuge: string[];
  fensterVoll?: boolean;
  fehlrunden: number;
}): KontextSignal[] {
  const signale: KontextSignal[] = [];
  if (r.werkzeuge.includes("lies_ergebnis")) signale.push("nachgelesen");
  if (r.fensterVoll) signale.push("fenster_voll");
  if (r.fehlrunden >= 2) signale.push("fehlrunden");
  if (LANGE_ARBEIT_RUNDEN.includes(r.runde)) signale.push("lange_arbeit");
  return signale;
}
