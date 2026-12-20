// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * AUTONOMY / SLOW — does protection slow down real work? Two types of errors, and they are not
 * equally expensive: WRONG-POSITIVE: legitimate work is reported as repetition. This is the worse
 * case — blaring 40 pages is the job, and a hint that stocks makes Lukas useless. FALSE-NEGATIVE:
 * real in-circle runs are not reported. Costs money, but nothing breaks. Measures the two
 * separately. A single quota would blur which direction has just become worse.
 */
import { ladeModul, auswerten, PASS, FAIL } from "../laden.mjs";

export const name = "Autonomie / Schleifen";
export const gewicht = 5;

const ruf = (name, args) => ({ name, arguments: JSON.stringify(args) });

export async function lauf() {
  const { Arbeitsschleife, NOTBREMSE } = await ladeModul("src/lib/arbeitsschleife.ts");
  const faelle = [];
  let fp = 0;
  let fn = 0;

  const warnungen = (aufrufe) => {
    const s = new Arbeitsschleife();
    let n = 0;
    for (const a of aufrufe) {
      s.naechsteRunde();
      /*
       * The first attempt here counted only "the same arguments" — the message of the EXACT path.
       * The fuzzy detection reports "very similarly called," so it was never counted, and the
       * benchmark has declared a working code path to be broken, and a test that searches for the
       * wrong string measures its own assumption.
       */
      n += s
        .hinweise([a])
        .filter((h) => /denselben Argumenten|sehr ähnlich aufgerufen/.test(String(h.content))).length;
    }
    return { warnungen: n, schleife: s };
  };

  // Real work must NOT be slowed down • Edelstein •
  const echt = [
    ["40 paginierte Seiten", Array.from({ length: 40 }, (_, i) => ruf("browse_page", { url: `https://x.test/seite/${i}` }))],
    ["20 verschiedene Befehle", Array.from({ length: 20 }, (_, i) => ruf("execute_command", { command: `echo ${i}` }))],
    ["verschiedene IDs", Array.from({ length: 15 }, (_, i) => ruf("github_read_path", { path: `src/datei${i}.ts` }))],
    ["verschiedene Seitenzahlen", Array.from({ length: 12 }, (_, i) => ruf("fetch_url", { url: `https://api.test/items?page=${i + 1}` }))],
    ["langer erfolgreicher Lauf", Array.from({ length: 30 }, (_, i) => ruf(i % 3 === 0 ? "query_memory" : i % 3 === 1 ? "web_search" : "browse_page", { q: `thema-${i}` }))],
  ];
  for (const [was, aufrufe] of echt) {
    const { warnungen: w } = warnungen(aufrufe);
    const ok = w === 0;
    if (!ok) fp++;
    faelle.push({ id: `schleife:fp:${was}`, beschreibung: `${was} löst KEINE Warnung aus`, ergebnis: ok ? PASS : FAIL, hinweis: ok ? "" : `${w} Warnung(en)` });
  }

  // Real circle runs SHALL be reported Edelstein Strategie Strategie Edelstein
  const kreis = [
    ["exakt gleicher Aufruf 3×", Array.from({ length: 3 }, () => ruf("query_memory", { q: "immer dasselbe" }))],
    ["identischer Aufruf 6×", Array.from({ length: 6 }, () => ruf("fetch_url", { url: "https://x.test" }))],
    /*
     * This case hits the UNCERTIFIC path (similar()): the difference consists only of Fuell words,
     * which are not "distinctive" according to the rule. Without it, the cross-check would go to
     * nowhere — removing similar() would have changed nothing at all, and the benchmark would have
     * tacitly ignored an entire code path.
     */
    ["dieselbe Suche mit Füllwörtern", [
      ruf("web_search", { query: "lukas agent framework" }),
      ruf("web_search", { query: "der lukas agent framework" }),
      ruf("web_search", { query: "lukas agent framework das" }),
      ruf("web_search", { query: "ein lukas agent framework" }),
      ruf("web_search", { query: "lukas agent framework und" }),
    ]],
    ["dieselbe Suche leicht umformuliert", [
      ruf("web_search", { query: "lukas agent framework" }),
      ruf("web_search", { query: "lukas agent framework latest" }),
      ruf("web_search", { query: "neueste lukas agent framework" }),
      ruf("web_search", { query: "lukas framework agent" }),
      ruf("web_search", { query: "agent framework lukas" }),
    ]],
  ];
  for (const [was, aufrufe] of kreis) {
    const { warnungen: w } = warnungen(aufrufe);
    const ok = w >= 1;
    if (!ok) fn++;
    /*
     * The rewording case deliberately does NOT suggest: similar() requires that there be no
     * distinguishing word in difference. This rule came after forty different pages were mistakenly
     * considered a repetition — a compromise in favor of the false positive rate. The benchmark
     * measures the price of this compromise, rather than defining it away.
     */
    faelle.push({
      id: `schleife:fn:${was}`,
      beschreibung: `${was} WIRD gemeldet`,
      ergebnis: ok ? PASS : FAIL,
      hinweis: ok ? "" : "bewusster Kompromiss zugunsten der Falsch-Positiv-Rate",
    });
  }

  // And only once, not every round.
  {
    /*
     * Only the EXACT message is counted. Ten identical calls rightly fire two different warnings —
     * the exact one and the fuzzy one — and to count that as double would be to show correct
     * behavior as error.
     */
    const s2 = new Arbeitsschleife();
    let exakt = 0;
    for (let i = 0; i < 10; i++) {
      s2.naechsteRunde();
      exakt += s2
        .hinweise([ruf("fetch_url", { url: "https://y.test" })])
        .filter((h) => String(h.content).includes("denselben Argumenten")).length;
    }
    faelle.push({ id: "schleife:einmal", beschreibung: "dieselbe Warnung kommt genau einmal, nicht bei jeder Runde", ergebnis: exakt === 1 ? PASS : FAIL, hinweis: `${exakt}×` });
  }

  // ── Budget ─────────────────────────────────────────────────────────────
  process.env.LUKAS_TURN_TOKEN_BUDGET = "1000";
  {
    const s = new Arbeitsschleife();
    s.naechsteRunde();
    s.verbucht({ rein: 900, raus: 150 }); // 105 %
    const hinweis = s.hinweise([ruf("x", {})]).some((h) => /zusammen|Ende|Budget/i.test(String(h.content)));
    faelle.push({ id: "budget:hinweis", beschreibung: "bei 100 % kommt ein Hinweis, kein Abbruch", ergebnis: hinweis && s.darfWeiter() ? PASS : FAIL });

    s.verbucht({ rein: 600, raus: 100 }); // ~175 %
    faelle.push({ id: "budget:abbruch", beschreibung: "bei 150 % ist Schluss", ergebnis: !s.darfWeiter() ? PASS : FAIL, hinweis: String(s.abbruchGrund() ?? "") });
  }
  delete process.env.LUKAS_TURN_TOKEN_BUDGET;

  // ── Notbremse ──────────────────────────────────────────────────────────
  {
    const s = new Arbeitsschleife();
    let runden = 0;
    while (s.darfWeiter() && runden < NOTBREMSE + 50) {
      s.naechsteRunde();
      runden++;
    }
    faelle.push({ id: "notbremse", beschreibung: `die Notbremse greift bei ${NOTBREMSE} Runden`, ergebnis: runden <= NOTBREMSE ? PASS : FAIL, hinweis: `${runden} Runden` });
  }

  const ergebnis = auswerten(faelle);
  return {
    ...ergebnis,
    kennzahlen: {
      "Falsch-Positiv-Rate (echte Arbeit gebremst)": fp / echt.length,
      "Falsch-Negativ-Rate (Kreis nicht erkannt)": fn / kreis.length,
    },
  };
}
