export declare function smsSize(text: string): {
    unicode: boolean;
    units: number;
    parts: number;
};
export declare const smsClockToleranceMs = 300000;
export declare function validSmsReference(value: unknown): value is string;
type ReceiptFields = {
    createdAt: Date | string;
    deliveryAt?: Date | string | null;
    deliveryCheckedAt?: Date | string | null;
    deliveryCode?: number | null;
    deliveryState?: string | null;
};
export declare function smsHttpRefusal(http: number): string | undefined;
export declare function isSmsApplicationRefusal(code: string): boolean;
/** Older releases recorded connection failures as "fehlgeschlagen".
 * Treat only a known, uncontradicted refusal as evidence of rejection.
 * A duplicated reference still counts even when it cannot be looked up. */
export declare function isSmsRefusal(status: unknown, hasReference: boolean, fields: Partial<ReceiptFields>): boolean;
/** Recheck saved evidence after a restore and when reading an older server.
 * The server supplies a reference only if it belongs to a single SMS. */
export declare function displaySmsReceipt(reference: unknown, fields: ReceiptFields, dbTimeMs?: number): "unconfirmed" | "conflict" | "delivered" | "failed" | "pending" | null;
export {};
