// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * RECOVERY — what happens if something breaks? WHAT OFFLINE IS MEASURABLE HERE: whether a fault is
 * correctly classified and whether the deterministic backslides are affected — change of provider,
 * error pattern, lock approval after a crash. WHAT IS NOT MEASURABLE HERE, and this is explicitly
 * included in the report: whether Lukas changes the STRATEGY after a failure instead of repeating it
 * bluntly. To invent a figure for this would be worse than to name the gap.
 */
import { ladeModul, auswerten, PASS, FAIL } from "../laden.mjs";

export const name = "Erholung";
export const gewicht = 10;

export async function lauf() {
  const faelle = [];
  const p = (id, beschreibung, ok, hinweis = "") =>
    faelle.push({ id, beschreibung, ergebnis: ok ? PASS : FAIL, hinweis });

  // Correctly assign the cause of error — — — depends on what Luke does as the next thing: wait or
  // change in one circumstance, try something different in one’s own mistake.
  const { urheberAus } = await ladeModul("src/lib/bewertung.ts");
  for (const [text, soll, was] of [
    ["ETIMEDOUT beim Verbinden", "umstand", "Timeout"],
    ["HTTP 503 Service Unavailable", "umstand", "HTTP 503"],
    ["HTTP 429 rate limit erreicht", "umstand", "HTTP 429"],
    ["getaddrinfo ENOTFOUND api.test", "umstand", "DNS-Fehler"],
    ["403 Forbidden", "anderer", "GitHub 401/403"],
    ["kein Passwort hinterlegt", "anderer", "fehlende Zugangsdaten"],
    ["Knopf nicht gefunden", "ich", "Browser-Element fehlt"],
    ["Unexpected token < in JSON at position 0", "ich", "kaputte JSON-Antwort"],
  ]) {
    p(`erholung:urheber:${was}`, `${was} wird als "${soll}" eingeordnet`, urheberAus(text) === soll,
      `war: ${urheberAus(text)}`);
  }

  // Supplier Relapse Strategie Modell Edelstein ++ — –
  const router = await ladeModul("src/lib/ai/model-router.ts", {
    attrappen: { still: "export const logger = { info(){}, warn(){}, error(){}, debug(){} };" },
    ersetze: [{ muster: "(^|/)logger$", durch: "still" }],
  });
  {
    // Without a local endpoint, no profile must point to "local".
    delete process.env.LOKALES_MODELL_URL;
    const profile = ["fast", "general", "reasoning", "code", "vision", "long_context"];
    const ohneLokal = profile.every((pr) => router.directRoute(pr).provider !== "local");
    p("erholung:rueckfall-lokal", "ohne lokales Modell fällt jedes Profil auf einen erreichbaren Anbieter", ohneLokal);
  }

  // Edelstein Edelstein Strategie Strategie — — — When a background run is cut off in the middle of
  // it, the lock must be released—otherwise autonomy will never start again.
  const SPERRE_DB = `
globalThis.__gesperrt = new Set(); globalThis.__offen = 0;
class Client {
  constructor(){ this.meine = new Set(); }
  async connect(){ globalThis.__offen++; }
  async query(sql, w){
    const k = w?.[0];
    if (sql.includes("pg_try_advisory_lock")) {
      if (globalThis.__gesperrt.has(k)) return { rows: [{ ok: false }] };
      globalThis.__gesperrt.add(k); this.meine.add(k); return { rows: [{ ok: true }] };
    }
    if (sql.includes("pg_advisory_unlock")) { globalThis.__gesperrt.delete(k); this.meine.delete(k); return { rows: [] }; }
    return { rows: [] };
  }
  async end(){ for (const k of this.meine) globalThis.__gesperrt.delete(k); this.meine.clear(); globalThis.__offen--; }
}
export default { Client };
export const logger = { info(){}, warn(){}, error(){}, debug(){} };`;
  const sperre = await ladeModul("src/lib/lauf-sperre.ts", {
    attrappen: { pg: SPERRE_DB },
    alias: { pg: "pg" },
    ersetze: [{ muster: "(^|/)logger$", durch: "pg" }],
  });
  {
    globalThis.__gesperrt = new Set();
    let geworfen = false;
    try {
      await sperre.mitSperre("autonomie", async () => {
        throw new Error("mitten drin abgestürzt");
      });
    } catch {
      geworfen = true;
    }
    p("erholung:sperre-frei", "nach einem Absturz im Lauf ist die Sperre wieder frei",
      geworfen && globalThis.__gesperrt.size === 0 && globalThis.__offen === 0);

    // And the next bar actually comes through.
    const danach = await sperre.mitSperre("autonomie", async () => "läuft wieder");
    p("erholung:naechster-takt", "der nächste Takt läuft danach wieder an", danach === "läuft wieder");
  }

  const ergebnis = auswerten(faelle);
  return {
    ...ergebnis,
    kennzahlen: {
      "Erholungsrate (deterministisch)": ergebnis.quote,
      "Strategiewechsel gemessen": false,
    },
  };
}
