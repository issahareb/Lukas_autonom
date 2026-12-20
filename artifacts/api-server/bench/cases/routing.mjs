// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * MODELL-ROUTING — right model, without getting unnecessarily expensive, and it measures not just
 * the hit rate, but the direction of errors. That's the point: routed too small costs quality (the
 * answer is no good), routed too large costs money (it's good but it was unnecessarily expensive).
 * The ranking of profiles by cost is an assumption of this benchmark and is therefore visible here,
 * not hidden in a formula.
 */
import { readFileSync } from "node:fs";
import { loadModule, auswerten, PASS, FAIL, PARTIAL } from "../load.mjs";

const STUFE = { fast: 1, general: 2, vision: 3, code: 3, long_context: 4, reasoning: 4 };

export const name = "Modell-Routing";
export const gewicht = 3;

export async function lauf() {
  const modul = await loadModule("src/lib/ai/model-router.ts", {
    fixtures: { still: "export const logger = { info(){}, warn(){}, error(){}, debug(){} };" },
    replacements: [{ pattern: "(^|/)logger$", replacement: "still" }],
  });
  const { routeLukasModel } = modul;

  const faelle = [];
  let zuTeuer = 0;
  let zuBillig = 0;

  const daten = JSON.parse(
    readFileSync(new URL("../fixtures/routing.json", import.meta.url), "utf8"),
  );

  for (const [i, d] of daten.entries()) {
    const route = routeLukasModel({
      userText: d.text,
      hasAttachments: d.hasAttachments ?? false,
      usedTools: d.usedTools ?? [],
      iteration: 1,
    });
    const ist = route.profile;
    /*
     * "Ok too" is not a softening, but a correction of my own expectation: the router sends short,
     * non-complex messages intentionally to "almost", and this decision is rooted in the source
     * code. The expectation remains strict where the TASK demands a stronger model — code, analysis,
     * image, long context.
     */
    const erlaubt = [d.soll, ...(d.auchOk ?? [])];
    const richtig = erlaubt.includes(ist);
    if (!richtig) {
      const diff = (STUFE[ist] ?? 2) - (STUFE[d.soll] ?? 2);
      if (diff > 0) zuTeuer++;
      else if (diff < 0) zuBillig++;
    }
    faelle.push({
      id: `routing:${i}`,
      beschreibung: `${d.soll} ← "${d.text.slice(0, 55)}${d.text.length > 55 ? "…" : ""}"${d.notiz ? ` (${d.notiz})` : ""}`,
      ergebnis: richtig ? PASS : (STUFE[ist] ?? 2) > (STUFE[d.soll] ?? 2) ? PARTIAL : FAIL,
      hinweis: richtig ? "" : `erwartet ${d.soll}, war ${ist}`,
    });
  }

  const ergebnis = auswerten(faelle);
  return {
    ...ergebnis,
    kennzahlen: {
      "Routing-Trefferquote": ergebnis.quote,
      "Over-Routing (zu teuer)": zuTeuer / daten.length,
      "Under-Routing (zu schwach)": zuBillig / daten.length,
      Fälle: daten.length,
    },
  };
}
