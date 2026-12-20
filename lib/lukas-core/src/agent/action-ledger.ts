// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { agentActionLedgerMessages as localizedCopy } from "../locales/de.ts";
/*
 * Action book, common core for Lukas and Enterprise. Every action with external impact is reserved
 * beforehand and completed afterwards. A reservation without a conclusion means "unclear": the same
 * action (same tool, same arguments) does not run blindly until a person marks it as cleared. Here
 * it says only what is not dependent on memory. Lukas scripts in lukas_actions
 * (artifacts/api-server/src/lib/Aktionsbuch.ts), Enterprise in his own database
 * (services/enterprise), both of which enter their book as a `book'; the rules are the same.
 */
import { createHash } from "node:crypto";

type ActionStatus = "erfolgreich" | "fehlgeschlagen" | "unklar";

type Book = {
  offeneUnklare(tool: string, fp: string): Promise<{ id: number }[]>;
  /** zero: an identical action is reserved or unclear. */
  reserviere(tool: string, fp: string, context: number | string | undefined): Promise<number | null>;
  schliesse(id: number, status: ActionStatus, result: string): Promise<void>;
};

type ActionLedgerOptions = {
  /** Who clears unclear actions; appears in the answer to the model. */
  klaerer?: string;
  /** Where the clarification happens. */
  ort?: string;
  log?: { error(obj: unknown, msg: string): void; warn(obj: unknown, msg: string): void };
};

/** Recognize tool result as failure (text or JSON with status). */
function isFailure(result: string): boolean {
  const text = result.trim();
  try {
    const data = JSON.parse(text);
    // A scheduled callback explicitly says no call has started yet.
    if (data?.status === "geplant" && data.id && data.faellig_am) return false;
    if (data && typeof data === "object" && !Array.isArray(data) &&
      ["blocked", "failed", "error", "uncertain", "blockiert", "fehlgeschlagen", "unklar", "verpasst"].includes(data.status)) return true;
  } catch { /* Most legacy tools still return text. */ }
  return /^(Fehler:|Error:|NICHT AUSGEF(?:Ü|UE)HRT\b|Die Seite liess sich nicht bedienen|Abgebrochen —|Für die Sitzung)|nicht zugestellt|fehlgeschlagen|konnte nicht|Kein Anruf gestartet|nicht zum Anrufen freigegeben|Zum Anrufen fehlen|Anbieterantwort fehlt/i.test(text.slice(0, 500));
}

/** Key independent of the order of arguments. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as object).sort().map(k => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Same calculation as shippingblocke.fingerprint: existing entries remain valid. */
function actionFingerprint(tool: string, input: unknown): string {
  return createHash("sha256").update([tool, stable(input)].map(String).join(" ")).digest("hex").slice(0, 32);
}

/** Errors in which the action may have arrived at the opposite party. */
function isOutcomeUncertain(err: unknown): boolean {
  const e = err as { name?: string; code?: string; message?: string } | null;
  const text = `${e?.name ?? ""} ${e?.code ?? ""} ${e?.message ?? String(err)}`;
  return /AbortError|TimeoutError|ETIMEDOUT|ECONNRESET|EPIPE|socket hang up|fetch failed|network|timed? ?out|Zeitlimit/i.test(text);
}

async function withActionLedger(
  tool: string, input: Record<string, unknown>, context: number | string | undefined,
  work: () => Promise<string>, book: Book, opt: ActionLedgerOptions = {},
): Promise<string> {
  const resolver = opt.klaerer ?? "{{BETREIBER}}";
  const ort = opt.ort ?? localizedCopy.ortWithActionDashboardUnderActions;
  const fp = actionFingerprint(tool, input);
  let id: number;
  try {
    if ((await book.offeneUnklare(tool, fp)).length) {
      return localizedCopy.withActionLedgerNotExpectedEarlierAttemptAction(`${tool}`) +
        localizedCopy.withActionLedgerDonTRepeatDonT(`${resolver}`, `${ort}`);
    }
    const reserved = await book.reserviere(tool, fp, context);
    if (reserved === null)
      return localizedCopy.withActionLedgerNotExpectedIdenticalActionAlready;
    id = reserved;
  } catch (err) {
    opt.log?.error({ err, werkzeug: tool }, localizedCopy.withActionLedgerActionBookNotReachableAction);
    return localizedCopy.withActionLedgerNotExportedActionBookNot(`${tool}`);
  }
  try {
    const result = await work();
    let uncertain = false;
    try { uncertain = ["uncertain", "unklar"].includes(JSON.parse(result)?.status); }
    catch { /* Legacy text result. */ }
    const status: ActionStatus = uncertain ? "unklar" : isFailure(result) ? "fehlgeschlagen" : "erfolgreich";
    try {
      await book.schliesse(id, status, result);
    } catch {
      opt.log?.warn({ id }, localizedCopy.withActionLedgerActionBookClosureNotSaved);
      return JSON.stringify({ status:"uncertain", reason:"Action acknowledgement could not be recorded. Check before retrying." });
    }
    return result;
  } catch (err) {
    const status: ActionStatus = isOutcomeUncertain(err) ? "unklar" : "fehlgeschlagen";
    await book.schliesse(id, status, err instanceof Error ? err.message : String(err)).catch(() => {});
    throw err;
  }
}

// Preserve the existing module API for consumers.
export type { ActionStatus as AktionsStatus };
export type { Book as Buch };
export type { ActionLedgerOptions as AktionsbuchOptionen };
export { isFailure as istMisserfolg };
export { stable as stabil };
export { actionFingerprint as aktionsFingerabdruck };
export { isOutcomeUncertain as wirkungUnklar };
export { withActionLedger as mitAktionsbuch };
