import type { Decision } from "./linked-decision.js";
/** A separate arithmetic check for operator-authorized, structured EUR records.
 * There is no extraction from free text and no model-defined policy. No branch
 * of this module authorizes a payment, quote, reimbursement or outgoing message. */
export type QuoteItems = {
    kind: "quote-v1";
    currency: "EUR";
    sku: string;
    quantity: number;
};
export type PriceList = {
    kind: "price-v1";
    currency: "EUR";
    sku: string;
    unitNetCents: number;
    minimumQuantity: number;
    discountFrom: number;
    discountBps: number;
    shippingNetCents: number;
    freeAtNetCents: number | null;
    taxBps: number;
};
export type ExpenseLines = {
    kind: "expense-v1";
    currency: "EUR";
    approval: "denied" | "pending" | "approved";
    lines: {
        id: string;
        cents: number;
        evidence: "verified" | "pending" | "missing" | "private" | "rejected";
    }[];
};
export type ExpenseRule = {
    kind: "expense-rule-v1";
    currency: "EUR";
    limitCents: number;
    missingEvidence: "exclude" | "review";
};
export type Calculation = {
    cents: number;
    reason: "calculated" | "denied";
} | {
    cents: null;
    reason: "insufficient-quantity" | "evidence-pending" | "approval-pending" | "missing-evidence";
};
export declare function calculateAmount(facts: QuoteItems | ExpenseLines, rules: PriceList | ExpenseRule): Calculation;
export declare function compareAmount(check: Calculation, ids: readonly [string, string], model: Decision): {
    status: string;
    reviewRequired: true;
    modelCents: number | null;
    calculatedCents: number | null;
    reason: "denied" | "calculated" | "insufficient-quantity" | "evidence-pending" | "approval-pending" | "missing-evidence";
    sources: string[];
};
