type Item = {
    role?: string;
    content?: unknown;
    [key: string]: unknown;
};
export type CacheMode = "implicit" | "explicit";
/** Explicit boundaries and the cache mode exist since GPT-5.6; older models know only the automatic. */
export declare function supportsCacheBoundaries(model: string): boolean;
/**
 * Marks what the next request will repeat. The latest question is never marked by hand: what stands
 * in front of it changes. With tools, the automatic boundary at the end stays on, because the next
 * round of the same turn continues exactly there. Without tools it would only cost money.
 *
 * The API writes at most four entries per request, the latest ones, but looks at all marks when it
 * reads. With the automatic boundary it also looks at earlier questions by itself, so two marks are
 * enough there and the one after the instructions is always among those written.
 */
export declare function withCacheBoundaries(input: Item[], hasTools: boolean, growingText?: boolean): {
    input: Item[];
    mode: CacheMode;
};
/** The same request without the newer fields, for a gateway that does not know them. */
export declare function withoutCacheBoundaries<T extends {
    input?: unknown;
    prompt_cache_options?: unknown;
}>(request: T): T;
export {};
