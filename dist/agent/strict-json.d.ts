/** JSON.parse keeps only the last duplicate key. Reject ambiguous tool inputs
 * and artifacts before they can be used. Never include source text in errors. */
export declare function parseStrictJson(source: string): unknown;
export declare function toolArguments(source: string): Record<string, unknown> | undefined;
