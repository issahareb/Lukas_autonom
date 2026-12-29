type Unit = number | null;
export type TokenBuckets = {
    fresh: Unit;
    read: Unit;
    write: Unit;
    output: Unit;
};
type Kind = "model" | "helper" | "retry" | "judge" | "tool" | "infrastructure";
export type RequestCharge = {
    taskId: string;
    jobId: string;
    attemptId: string;
    account: string | null;
    route: string;
    requestId: string | null;
    kind: Kind;
    status: string;
    usage: TokenBuckets | null;
    billedMicros: Unit;
    reportedMicros: Unit;
    normalizedMicros: Unit;
    estimatedMicros: Unit;
    heldMicros: Unit;
};
type StoredCall = {
    id: string;
    rootId: string;
    auftragId: string;
    provider: string;
    model: string;
    quelle: string;
    phase: string;
    status: string;
    eingabe: Unit;
    ausgabe: Unit;
    cacheLesen: Unit;
    cacheSchreiben: Unit;
    nachweis: {
        requestId?: string;
        accountRef?: string;
        heldMicros?: number;
        usage?: Record<string, unknown>;
    } | null;
};
/** Integer micro-USD per million tokens, rounded once at the request boundary. */
export declare function normalizedPrice(tokens: TokenBuckets, rates: TokenBuckets): Unit;
export declare function safeRequestId(value: unknown): string | undefined;
export declare function requestIdFrom(headers?: Pick<Headers, "get">): string | undefined;
/** v2 database reader. Missing identities, cache buckets and invoice data
 * remain unknown. A response object ID alone is not a request ID. */
export declare function storedRequests(calls: readonly StoredCall[]): RequestCharge[];
export declare function matchRequests(rows: readonly RequestCharge[]): {
    retained: number[];
    conflicts: Set<number>;
};
export declare function reconcileRequests(rows: readonly RequestCharge[]): {
    conflicts: number;
    replays: number;
    byTask: {
        tokens: Unit;
        billedMicros: Unit;
        normalizedMicros: Unit;
        reportedMicros: Unit;
        estimatedMicros: Unit;
        infraMicros: Unit;
        heldMicros: Unit;
        unlinked: number;
        unknownBills: number;
        attempts: number;
        savingsEligible: boolean;
        taskId: string;
    }[];
    tokens: Unit;
    billedMicros: Unit;
    normalizedMicros: Unit;
    reportedMicros: Unit;
    estimatedMicros: Unit;
    infraMicros: Unit;
    heldMicros: Unit;
    unlinked: number;
    unknownBills: number;
    attempts: number;
    savingsEligible: boolean;
};
type InvoiceItem = Pick<RequestCharge, "account" | "route" | "attemptId" | "requestId" | "billedMicros"> & {
    currency: "USD";
};
/** Match operator-supplied invoice evidence offline. Never infer a refund,
 * substitute a common price or mutate the live spending account. */
export declare function matchInvoices(rows: readonly RequestCharge[], invoices: readonly InvoiceItem[]): {
    invoiceReplays: number;
    matchedInvoices: number;
    conflicts: number;
    replays: number;
    byTask: {
        tokens: Unit;
        billedMicros: Unit;
        normalizedMicros: Unit;
        reportedMicros: Unit;
        estimatedMicros: Unit;
        infraMicros: Unit;
        heldMicros: Unit;
        unlinked: number;
        unknownBills: number;
        attempts: number;
        savingsEligible: boolean;
        taskId: string;
    }[];
    tokens: Unit;
    billedMicros: Unit;
    normalizedMicros: Unit;
    reportedMicros: Unit;
    estimatedMicros: Unit;
    infraMicros: Unit;
    heldMicros: Unit;
    unlinked: number;
    unknownBills: number;
    attempts: number;
    savingsEligible: boolean;
};
export {};
