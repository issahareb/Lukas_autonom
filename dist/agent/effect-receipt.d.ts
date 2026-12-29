type Outcome = "accepted" | "delivered" | "started" | "scheduled" | "applied" | "partial" | "cancelled" | "unknown" | "proposed";
type Facts = {
    reference: string;
    destination: string;
    status: Outcome;
};
export type Evidence = Facts & ({
    kind: "email" | "sms" | "call" | "clickup";
} | {
    kind: "callback";
    due?: string;
} | {
    kind: "order";
    sku: string;
    quantity: number;
    unit: string;
    amountMinor: number;
    currency: string;
    account: string;
});
export type Receipt = Readonly<Evidence & {
    version: 1;
    task: string;
    actor: string;
    step: string;
    inputVersion: string;
    observedAt: number;
    expiresAt: number;
}>;
export type RecordEvidence = (proof: Evidence) => void;
/** Per invocation, in memory only. Neither JSON nor a provider-supplied step
 * is a capability. Adapters stage data and the dispatcher commits only after
 * the enclosing action has durably closed. No payloads or credentials leave
 * the invocation. */
export declare function createReceiptBook({ task, actor, now, }: {
    task: string;
    actor: string;
    now?: () => number;
}): Readonly<{
    begin: (tool: string, source: Record<string, unknown>) => Readonly<{
        record: RecordEvidence;
        commit: () => Readonly<Facts & {
            kind: "email" | "sms" | "call" | "clickup";
        } & {
            version: 1;
            task: string;
            actor: string;
            step: string;
            inputVersion: string;
            observedAt: number;
            expiresAt: number;
        }> | Readonly<Facts & {
            kind: "callback";
            due?: string;
        } & {
            version: 1;
            task: string;
            actor: string;
            step: string;
            inputVersion: string;
            observedAt: number;
            expiresAt: number;
        }> | Readonly<Facts & {
            kind: "order";
            sku: string;
            quantity: number;
            unit: string;
            amountMinor: number;
            currency: string;
            account: string;
        } & {
            version: 1;
            task: string;
            actor: string;
            step: string;
            inputVersion: string;
            observedAt: number;
            expiresAt: number;
        }> | undefined;
        discard: () => void;
    }>;
    valid: (r: Receipt) => boolean;
    current: () => readonly Receipt[];
}>;
export type ReceiptBook = ReturnType<typeof createReceiptBook>;
export {};
