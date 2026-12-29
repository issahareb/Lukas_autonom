type Identities = (text: string) => {
    id: string;
    titel: string;
    aliases: string[];
}[];
export declare function queryWords(query: string): string[];
export declare function stem(word: string): string;
export declare function rarity(query: string, texts: readonly string[]): (word: string) => number;
/** Parse one already-authorised question for the lifetime of this search.
 * Neither evidence nor permissions are kept here or shared with a later search.
 * The caller still revalidates the visibility of every selected source. */
export declare function prepareMemoryQuery(query: string, projectsInText?: Identities): Readonly<{
    words: readonly string[];
    aliases: readonly string[];
    namesProject: boolean;
    rarity: (texts: readonly string[]) => (w: string) => number;
    score(text: string, weight?: (word: string) => number): number;
    accepts(text: string, semantic?: number): boolean;
}>;
export declare function lexicalRelevance(query: string, text: string, projectsInText?: Identities, weight?: (word: string) => number): number;
export declare function relevantEnough(query: string, text: string, semantic?: number, identities?: Identities): boolean;
/** Show a contiguous source window near the highest density of distinct
 * query words. Always retain source labels and the ending (claim status,
 * attribution or a later correction). Offsets refer to the unmodified text. */
export declare function memoryExcerpt(query: string, text: string, limit?: number): string;
export declare function boundedMemory(hits: Array<{
    text: string;
}>, maxChars?: number, query?: string): string;
export declare function searchApproved<T>(load: () => Promise<readonly T[]>, evaluate: (hitsValue: T) => number, limit: number): Promise<T[]>;
export { stem as grundform };
export { rarity as seltenheit };
export { searchApproved as sucheFreigegeben };
