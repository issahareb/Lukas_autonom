// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { agentActionLedgerMessages as localizedCopy } from "../locales/de.ts";
// Personal and Enterprise share the dispatch rule. A durable reservation
// precedes the provider call. An unresolved handoff blocks a repeat until
// the operator checks the outcome. Each product owns its storage and locks.
import { createHash } from "node:crypto";

// Stored values must remain readable across mixed-version deployments.
export type ActionStatus = "erfolgreich" | "fehlgeschlagen" | "unklar";

export type ActionStore = {
  findUnresolved(tool: string, fingerprint: string): Promise<{ id: number; conversation?: number | null }[]>;
  /** Atomically reserve the action. Return null if an existing attempt blocks it. */
  reserve(tool: string, fingerprint: string, context: number | string | undefined): Promise<number | null>;
  complete(id: number, status: ActionStatus, result: string): Promise<void>;
};

/** @deprecated Use ActionStore for new integrations. */
export type Book = {
  offeneUnklare: ActionStore["findUnresolved"];
  reserviere: ActionStore["reserve"];
  schliesse: ActionStore["complete"];
};

/** Bind all three operations before the first read, including the final receipt write. */
export function bindActionStore(store: ActionStore | Book): ActionStore {
  const [lookup, reserve, complete] = "findUnresolved" in store
    ? [store.findUnresolved, store.reserve, store.complete] as const
    : [store.offeneUnklare, store.reserviere, store.schliesse] as const;
  if (typeof lookup !== "function" || typeof reserve !== "function" || typeof complete !== "function") {
    throw new TypeError("Incomplete action store");
  }
  return {
    async findUnresolved(tool, fingerprint) {
      const rows = await lookup.call(store, tool, fingerprint);
      if (!Array.isArray(rows)) throw new TypeError("Invalid action lookup");
      return rows;
    },
    reserve: reserve.bind(store),
    complete: complete.bind(store),
  };
}

export type ActionLedgerOptions = {
  resolver?: string;
  reviewLocation?: string;
  /** @deprecated Use resolver. */
  klaerer?: string;
  /** @deprecated Use reviewLocation. */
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

/** Failures that can occur after a provider has already accepted the action. */
export function isOutcomeUncertain(err: unknown): boolean {
  const e = err as { name?: string; code?: string; message?: string } | null;
  if (e?.name === "UnconfirmedAction" || e?.name === "UnconfirmedDial" || e?.code === "EDELIVERYUNKNOWN") return true;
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
  storage: ActionStore | Book,
  opt: ActionLedgerOptions = {},
): Promise<string> {
  const resolver = opt.resolver ?? opt.klaerer ?? "{{BETREIBER}}";
  const reviewLocation = opt.reviewLocation ?? opt.ort ?? localizedCopy.ortWithActionDashboardUnderActions;
  const effect = purchaseEffect(tool, input);
  const fp = effect?.key ?? actionFingerprint(tool, input);
  const ledgerTool = effect ? "mcp_call" : tool;
  let id: number;
  let store: ActionStore;
  try {
    store = bindActionStore(storage);
    for (const key of [{ tool: ledgerTool, fingerprint: fp }, ...(effect?.aliases ?? [])]) {
      const unresolved = await store.findUnresolved(key.tool, key.fingerprint);
      if (unresolved.length) {
        const prior = unresolved[0]!;
        const same = typeof context === "number" && context > 0 && prior?.conversation === context;
        const where = same ? localizedCopy.chatReviewLocation : reviewLocation;
        if (ledgerTool === "browser_do") {
          // A permission number is not an action receipt. Never disclose another chat's id.
          const ref = same && Number.isSafeInteger(prior.id) && prior.id > 0 ? " #" + prior.id : "";
          return localizedCopy.unresolvedBrowser(ref, where);
        }
        return (
          localizedCopy.withActionLedgerNotExpectedEarlierAttemptAction(`${tool}`) +
          localizedCopy.withActionLedgerDonTRepeatDonT(`${resolver}`, where)
        );
      }
    }
    const reserved = await store.reserve(ledgerTool, fp, context);
    if (reserved === null) return localizedCopy.withActionLedgerNotExpectedIdenticalActionAlready;
    if (!Number.isSafeInteger(reserved) || reserved <= 0) throw new TypeError("Invalid action reservation");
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
      await store.complete(id, status, result);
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
    try {
      await store.complete(id, status, err instanceof Error ? err.message : String(err));
    } catch {
      // Preserve the original provider error even if the storage driver throws synchronously.
      opt.log?.warn({ id }, localizedCopy.withActionLedgerActionBookClosureNotSaved);
    }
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
