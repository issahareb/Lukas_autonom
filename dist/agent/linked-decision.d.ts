/** Server-side, read-only work order. Bind both callbacks to the same authorised
 * tenant and principal. Only use references from trusted application metadata.
 * Model output, mail bodies and untrusted links never select a principal. */
export type Reference = {
    id: string;
    scope: string;
    body: string;
};
export type LinkedCase = Reference & {
    reference: string;
};
export type DecisionType = "integer" | "boolean" | "string";
export type Decision = {
    answer: number | boolean | string | null;
    sources: [string, string];
};
export type Order = {
    scope: string;
    caseId: string;
    question: string;
    output: DecisionType;
    readCase: (id: string, signal: AbortSignal) => Promise<LinkedCase>;
    readReference: (id: string, signal: AbortSignal) => Promise<Reference>;
    signal: AbortSignal;
};
export declare const decisionSystem: string;
export declare function decisionQuestion(id: string, question: string, output: DecisionType): string;
export declare function collectLinkedEvidence(order: Order): Promise<{
    prompt: string;
    ids: readonly [string, string];
    output: DecisionType;
}>;
export declare function parseDecision(raw: string, output: DecisionType, ids: readonly [string, string]): Decision | null;
