// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Reciprocal Rank Fusion.
 *
 * Volltext (Wortstamm), Bedeutung (Einbettung) und Stichwortnaehe messen auf
 * verschiedenen Skalen. Ihre Rohwerte zu addieren hiesse, Aepfel mit Birnen zu
 * verrechnen; ihre RAENGE lassen sich dagegen fair vereinen. Ein Treffer, den
 * zwei Verfahren weit oben sehen, schlaegt einen, den nur eines sieht.
 *
 * k = 60 ist der uebliche Wert aus der Literatur (Cormack et al. 2009): er
 * daempft den Unterschied zwischen Platz 1 und 2, ohne die Spitze egal zu machen.
 */
export function rrf<T extends string | number>(listen: T[][], k = 60): Map<T, number> {
  const punkte = new Map<T, number>();
  for (const liste of listen) {
    // Ein Duplikat darf auch den Rang der nachfolgenden Treffer nicht verschlechtern.
    [...new Set(liste)].forEach((id, i) => {
      punkte.set(id, (punkte.get(id) ?? 0) + 1 / (k + i + 1));
    });
  }
  return punkte;
}

/** Auf 0..1 bezogen auf das bestmoegliche Ergebnis (Platz 1 in allen Listen). */
export function rrfNormiert<T extends string | number>(listen: T[][], k = 60): Map<T, number> {
  const roh = rrf(listen, k);
  const max = listen.filter(l => l.length).length / (k + 1);
  const out = new Map<T, number>();
  for (const [id, p] of roh) out.set(id, max > 0 ? p / max : 0);
  return out;
}
