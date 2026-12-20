// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Reciprocal Rank Fusion. Full text (word root), meaning (embedding) and keyword proximity measure
 * on different scales. Adding their raw values means calculating apples with pears; their RAENGE, on
 * the other hand, can be fairly combined. A hit that two methods see high up strikes one that only
 * one sees. k = 60 is the usual value from the literature (Cormack et al. 2009): it dampens the
 * difference between 1st and 2nd place without making the top matter.
 */
export function rrf<T extends string | number>(listen: T[][], k = 60): Map<T, number> {
  const punkte = new Map<T, number>();
  for (const liste of listen) {
    // A duplicate must not deteriorate the rank of the subsequent hits.
    [...new Set(liste)].forEach((id, i) => {
      punkte.set(id, (punkte.get(id) ?? 0) + 1 / (k + i + 1));
    });
  }
  return punkte;
}

/** 0..1 based on the best possible result (place 1 in all lists). */
export function rrfNormiert<T extends string | number>(listen: T[][], k = 60): Map<T, number> {
  const roh = rrf(listen, k);
  const max = listen.filter(l => l.length).length / (k + 1);
  const out = new Map<T, number>();
  for (const [id, p] of roh) out.set(id, max > 0 ? p / max : 0);
  return out;
}
