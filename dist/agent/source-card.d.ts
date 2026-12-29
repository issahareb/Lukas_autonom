/** Compact diagnostic stored with an assistant message. Never store excerpts
 * or complete URLs here. A page match does not establish that a claim is true. */
export type CitationKind = "page" | "listing" | "data" | "unread";
export type QuoteMatch = "found" | "missing" | "unverified" | "none";
export type Citation = {
    host: string;
    kind: CitationKind;
    quote: QuoteMatch;
};
export type SourceCard = {
    links: Citation[];
    repeatedHost: boolean;
    repeatedQuote: boolean;
    truncated: boolean;
};
export declare const SOURCE_LIMIT = 12;
type Step = {
    tool: string;
    input: string;
    result: string;
    ok: boolean;
    ms: number;
};
export declare function sourceCardStep(card: SourceCard): Step;
export declare function isSourceCard(step: Step): boolean;
/** Older clients still see a regular diagnostic step. A tool cannot announce
 * verification by placing a matching string inside its own output. */
export declare function readSourceCard(steps: readonly Step[]): SourceCard | null;
export {};
