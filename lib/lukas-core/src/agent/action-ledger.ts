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

export type ActionStatus = "erfolgreich" | "fehlgeschlagen" | "unklar";

export type Book = {
  offeneUnklare(tool: string, fp: string): Promise<{ id: number }[]>;
  /** zero: an identical action is reserved or unclear. */
  reserviere(tool: string, fp: string, context: number | string | undefined): Promise<number | null>;
  schliesse(id: number, status: ActionStatus, result: string): Promise<void>;
};

export type ActionLedgerOptions = {
  /** Who clears unclear actions; appears in the answer to the model. */
  klaerer?: string;
  /** Where the clarification happens. */
  ort?: string;
  log?: { error(obj: unknown, msg: string): void; warn(obj: unknown, msg: string): void };
};

/** Recognize tool result as failure (text or JSON with status). */
export function isFailure(result: string): boolean {
  const text = result.trim();
  // Subject text is user data. It can describe an unrelated failure.
  if (/^E-Mail vom Mailserver akzeptiert\. An: [^|\n]+ \| Betreff: .* \| Message-ID: .+/s.test(text)) return false;
  try {
    const data = JSON.parse(text);
    // A scheduled callback explicitly says no call has started yet.
    if (data?.status === "geplant" && data.id && data.faellig_am) return false;
    if(data?.status==="applied" && data.reference && data.actionId) return false;
    if(data?.status==="accepted" && data.result?.ok && data.result?.reference) return false;
    if (
      data &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      ["blocked", "failed", "error", "uncertain", "blockiert", "fehlgeschlagen", "unklar", "verpasst"].includes(
        data.status,
      )
    )
      return true;
  } catch {
    /* Most legacy tools still return text. */
  }
  return /^(Fehler:|Error:|NICHT AUSGEF(?:Ü|UE)HRT\b|Die Seite liess sich nicht bedienen|Abgebrochen —|Für die Sitzung)|nicht zugestellt|fehlgeschlagen|konnte nicht|Kein Anruf gestartet|nicht zum Anrufen freigegeben|Zum Anrufen fehlen|Anbieterantwort fehlt/i.test(
    text.slice(0, 500),
  );
}

/** Key independent of the order of arguments. */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Same calculation as shippingblocke.fingerprint: existing entries remain valid. */
export function actionFingerprint(tool: string, input: unknown): string {
  return createHash("sha256")
    .update([tool, stable(input)].map(String).join(" "))
    .digest("hex")
    .slice(0, 32);
}

// This list can only add protection. It never grants access or classifies an
// unknown tool as safe. An explicit provider contract takes precedence over
// inference when one is available.
const PURCHASE =
  /^(?:(?:place|create|submit|confirm|make)_?(?:purchase_?)?order|purchase|buy|order|checkout|bestellen|bestellung_aufgeben)$/i;

/** An effect key is a conservative interlock, never a permission. Only drop
 * top-level annotations here. The approval hash still covers the full input.
 * Preserve old exact keys for reservations made before the upgrade.
 */
export function purchaseEffect(tool: string, input: Record<string, unknown> = {}) {
  const generic = tool === "mcp_call";
  if (!generic && !tool.startsWith("mcp__")) return null;
  const name = generic ? String(input.tool ?? "").trim() : tool;
  const parts = /^mcp__([a-z0-9_-]+?)__(.+)$/i.exec(name);
  const operation = parts?.[2] ?? name.replace(/^mcp__/, "");
  if (!PURCHASE.test(operation)) return null;
  const server = parts?.[1] ?? (generic && typeof input.server === "string" ? input.server : "");
  const args = generic ? (input.args ?? {}) : input;
  const material =
    args && typeof args === "object" && !Array.isArray(args)
      ? Object.fromEntries(Object.entries(args).filter(([key]) => !/^(?:memo|notes?|comments?)$/i.test(key)))
      : args;
  const qualified = "mcp__" + server + "__" + operation;
  const aliases = [
    { tool, fingerprint: actionFingerprint(tool, input) },
    { tool: "mcp_call", fingerprint: actionFingerprint("mcp_call", { server, tool: operation, args }) },
    { tool: "mcp_call", fingerprint: actionFingerprint("mcp_call", { tool: qualified, args }) },
    { tool: qualified, fingerprint: actionFingerprint(qualified, args) },
  ];
  return {
    server,
    operation,
    key: actionFingerprint("purchase:v1", { server, operation, material }),
    aliases: aliases.filter(
      (item, index) => aliases.findIndex((other) => other.fingerprint === item.fingerprint) === index,
    ),
  };
}

/** Errors in which the action may have arrived at the opposite party. */
export function isOutcomeUncertain(err: unknown): boolean {
  const e = err as { name?: string; code?: string; message?: string } | null;
  const text = `${e?.name ?? ""} ${e?.code ?? ""} ${e?.message ?? String(err)}`;
  return /AbortError|TimeoutError|ETIMEDOUT|ECONNRESET|EPIPE|socket hang up|fetch failed|network|timed? ?out|Zeitlimit/i.test(
    text,
  );
}

export async function withActionLedger(
  tool: string,
  input: Record<string, unknown>,
  context: number | string | undefined,
  work: (reservedId: number) => Promise<string>,
  book: Book,
  opt: ActionLedgerOptions = {},
): Promise<string> {
  const resolver = opt.klaerer ?? "{{BETREIBER}}";
  const ort = opt.ort ?? localizedCopy.ortWithActionDashboardUnderActions;
  const effect = purchaseEffect(tool, input);
  const fp = effect?.key ?? actionFingerprint(tool, input);
  const ledgerTool = effect ? "mcp_call" : tool;
  let id: number;
  try {
    for (const key of [{ tool: ledgerTool, fingerprint: fp }, ...(effect?.aliases ?? [])]) {
      if ((await book.offeneUnklare(key.tool, key.fingerprint)).length) {
        return (
          localizedCopy.withActionLedgerNotExpectedEarlierAttemptAction(`${tool}`) +
          localizedCopy.withActionLedgerDonTRepeatDonT(`${resolver}`, `${ort}`)
        );
      }
    }
    const reserved = await book.reserviere(ledgerTool, fp, context);
    if (reserved === null) return localizedCopy.withActionLedgerNotExpectedIdenticalActionAlready;
    id = reserved;
  } catch (err) {
    opt.log?.error({ err, werkzeug: tool }, localizedCopy.withActionLedgerActionBookNotReachableAction);
    return localizedCopy.withActionLedgerNotExportedActionBookNot(`${tool}`);
  }
  try {
    const result = await work(id);
    let uncertain = false;
    try {
      const state = JSON.parse(result)?.status;
      uncertain = ["uncertain", "unklar", "unknown", "disputed"].includes(state) || (!!effect && state === "pending");
    } catch {
      /* Legacy text result. */
    }
    const status: ActionStatus = uncertain ? "unklar" : isFailure(result) ? "fehlgeschlagen" : "erfolgreich";
    try {
      await book.schliesse(id, status, result);
    } catch {
      opt.log?.warn({ id }, localizedCopy.withActionLedgerActionBookClosureNotSaved);
      return JSON.stringify({
        status: "uncertain",
        reason: "Action acknowledgement could not be recorded. Check before retrying.",
      });
    }
    return result;
  } catch (err) {
    // A parse error or unexpected SDK failure after an order handoff cannot
    // establish absence. Only the bound status adapter can do that.
    const status: ActionStatus = effect || isOutcomeUncertain(err) ? "unklar" : "fehlgeschlagen";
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
