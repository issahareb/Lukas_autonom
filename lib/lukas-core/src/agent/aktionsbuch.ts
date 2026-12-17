// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Aktionsbuch, gemeinsamer Kern fuer Lukas und Enterprise.
 *
 * Jede Aktion mit Aussenwirkung wird vorher reserviert und nachher
 * abgeschlossen. Eine Reservierung ohne Abschluss heisst "unklar": dieselbe
 * Aktion (gleiches Werkzeug, gleiche Argumente) laeuft dann nicht blind noch
 * einmal, bis ein Mensch sie als geklaert markiert. Ist das Buch nicht
 * erreichbar, laeuft die Aktion nicht (fail-closed).
 *
 * Hier steht nur, was nicht vom Speicher abhaengt. Lukas bucht in
 * lukas_aktionen (artifacts/api-server/src/lib/aktionsbuch.ts), Enterprise
 * in seiner eigenen Datenbank (services/enterprise). Beide geben ihr Buch
 * als `Buch` hinein; die Regeln sind dieselben.
 */
import { createHash } from "node:crypto";

export type AktionsStatus = "erfolgreich" | "fehlgeschlagen" | "unklar";

export type Buch = {
  offeneUnklare(werkzeug: string, fp: string): Promise<{ id: number }[]>;
  /** null: eine identische Aktion ist reserviert oder unklar. */
  reserviere(werkzeug: string, fp: string, kontext: number | string | undefined): Promise<number | null>;
  schliesse(id: number, status: AktionsStatus, ergebnis: string): Promise<void>;
};

export type AktionsbuchOptionen = {
  /** Wer unklare Aktionen klaert; erscheint in der Antwort an das Modell. */
  klaerer?: string;
  /** Wo die Klaerung passiert. */
  ort?: string;
  log?: { error(obj: unknown, msg: string): void; warn(obj: unknown, msg: string): void };
};

/** Werkzeugergebnis als Misserfolg erkennen (Text oder JSON mit status). */
export function istMisserfolg(ergebnis: string): boolean {
  const text = ergebnis.trim();
  try {
    const data = JSON.parse(text);
    // A scheduled callback explicitly says no call has started yet.
    if (data?.status === "geplant" && data.id && data.faellig_am) return false;
    if (data && typeof data === "object" && !Array.isArray(data) &&
      ["blocked", "failed", "error", "uncertain", "blockiert", "fehlgeschlagen", "unklar", "verpasst"].includes(data.status)) return true;
  } catch { /* Most legacy tools still return text. */ }
  return /^(Fehler:|Error:|NICHT AUSGEF(?:Ü|UE)HRT\b|Die Seite liess sich nicht bedienen|Abgebrochen —|Für die Sitzung)|nicht zugestellt|fehlgeschlagen|konnte nicht|Kein Anruf gestartet|nicht zum Anrufen freigegeben|Zum Anrufen fehlen|Anbieterantwort fehlt/i.test(text.slice(0, 500));
}

/** Schluessel unabhaengig von der Reihenfolge der Argumente. */
export function stabil(wert: unknown): string {
  if (Array.isArray(wert)) return `[${wert.map(stabil).join(",")}]`;
  if (wert && typeof wert === "object") {
    return `{${Object.keys(wert as object).sort().map(k => `${JSON.stringify(k)}:${stabil((wert as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(wert ?? null);
}

/** Gleiche Berechnung wie versandsperre.fingerabdruck: bestehende Eintraege bleiben gueltig. */
export function aktionsFingerabdruck(werkzeug: string, input: unknown): string {
  return createHash("sha256").update([werkzeug, stabil(input)].map(String).join(" ")).digest("hex").slice(0, 32);
}

/** Fehler, bei denen die Aktion beim Gegenueber trotzdem angekommen sein kann. */
export function wirkungUnklar(err: unknown): boolean {
  const e = err as { name?: string; code?: string; message?: string } | null;
  const text = `${e?.name ?? ""} ${e?.code ?? ""} ${e?.message ?? String(err)}`;
  return /AbortError|TimeoutError|ETIMEDOUT|ECONNRESET|EPIPE|socket hang up|fetch failed|network|timed? ?out|Zeitlimit/i.test(text);
}

export async function mitAktionsbuch(
  werkzeug: string, input: Record<string, unknown>, kontext: number | string | undefined,
  arbeit: () => Promise<string>, buch: Buch, opt: AktionsbuchOptionen = {},
): Promise<string> {
  const klaerer = opt.klaerer ?? "{{BETREIBER}}";
  const ort = opt.ort ?? "im Dashboard unter Aktionen";
  const fp = aktionsFingerabdruck(werkzeug, input);
  let id: number;
  try {
    if ((await buch.offeneUnklare(werkzeug, fp)).length) {
      return `NICHT AUSGEFUEHRT: Ein frueherer Versuch genau dieser Aktion (${werkzeug}) hat keinen Abschluss — ob er beim Gegenueber angekommen ist, ist unklar. ` +
        `Nicht wiederholen und keinen Umweg suchen. Sag ${klaerer}, dass der Stand geprueft und die Aktion ${ort} als geklaert markiert werden muss.`;
    }
    const reserved = await buch.reserviere(werkzeug, fp, kontext);
    if (reserved === null)
      return "NICHT AUSGEFUEHRT: Identische Aktion läuft bereits oder ihr Ergebnis ist unklar. Stand prüfen und nicht erneut ausführen.";
    id = reserved;
  } catch (err) {
    opt.log?.error({ err, werkzeug }, "Aktionsbuch nicht erreichbar; Aktion mit Aussenwirkung wird nicht ausgefuehrt");
    return `NICHT AUSGEFUEHRT: Das Aktionsbuch ist gerade nicht erreichbar, deshalb laeuft "${werkzeug}" nicht (sonst koennte die Aktion unbemerkt doppelt passieren). Sag das ehrlich.`;
  }
  try {
    const ergebnis = await arbeit();
    let uncertain = false;
    try { uncertain = ["uncertain", "unklar"].includes(JSON.parse(ergebnis)?.status); }
    catch { /* Legacy text result. */ }
    const status: AktionsStatus = uncertain ? "unklar" : istMisserfolg(ergebnis) ? "fehlgeschlagen" : "erfolgreich";
    await buch.schliesse(id, status, ergebnis).catch(() => opt.log?.warn({ id }, "Aktionsbuch: Abschluss nicht gespeichert"));
    return ergebnis;
  } catch (err) {
    const status: AktionsStatus = wirkungUnklar(err) ? "unklar" : "fehlgeschlagen";
    await buch.schliesse(id, status, err instanceof Error ? err.message : String(err)).catch(() => {});
    throw err;
  }
}
