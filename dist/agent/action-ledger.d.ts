export type ActionStatus = "erfolgreich" | "fehlgeschlagen" | "unklar";
export type ActionStore = {
    findUnresolved(tool: string, fingerprint: string): Promise<{
        id: number;
    }[]>;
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
export declare function bindActionStore(store: ActionStore | Book): ActionStore;
export type ActionLedgerOptions = {
    resolver?: string;
    reviewLocation?: string;
    /** @deprecated Use resolver. */
    klaerer?: string;
    /** @deprecated Use reviewLocation. */
    ort?: string;
    log?: {
        error(obj: unknown, msg: string): void;
        warn(obj: unknown, msg: string): void;
    };
};
/** Recognize tool result as failure (text or JSON with status). */
export declare function isFailure(result: string): boolean;
/** Key independent of the order of arguments. */
export declare function stable(value: unknown): string;
/** Same calculation as shippingblocke.fingerprint: existing entries remain valid. */
export declare function actionFingerprint(tool: string, input: unknown): string;
/** An effect key is a conservative interlock, never a permission. Only drop
 * top-level annotations here. The approval hash still covers the full input.
 * Preserve old exact keys for reservations made before the upgrade.
 */
export declare function purchaseEffect(tool: string, input?: Record<string, unknown>): {
    server: string;
    operation: string;
    key: string;
    aliases: {
        tool: string;
        fingerprint: string;
    }[];
} | null;
/** Failures that can occur after a provider has already accepted the action. */
export declare function isOutcomeUncertain(err: unknown): boolean;
export declare function withActionLedger(tool: string, input: Record<string, unknown>, context: number | string | undefined, work: (reservedId: number) => Promise<string>, storage: ActionStore | Book, opt?: ActionLedgerOptions): Promise<string>;
export type { ActionStatus as AktionsStatus };
export type { Book as Buch };
export type { ActionLedgerOptions as AktionsbuchOptionen };
export { isFailure as istMisserfolg };
export { stable as stabil };
export { actionFingerprint as aktionsFingerabdruck };
export { isOutcomeUncertain as wirkungUnklar };
export { withActionLedger as mitAktionsbuch };
