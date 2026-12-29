/** Exact typed references for retrieval only. They are never authority to
 * access a repository. A bare date or number is not a work item. */
export type WorkReference = {
    kind: "pull" | "issue";
    number: string;
    repository?: string;
};
export declare function workReferences(text: string): WorkReference[];
/** Comparisons may cite separate sources. Never match a prefix, a different
 * kind, or a different repo for an explicitly qualified URL. */
export declare function hasWorkReference(expected: readonly WorkReference[], text: string): boolean;
/** A ranked list of already authorised hits can contain many notes about the
 * same record. Reserve one position per requested identity before filling
 * the remaining positions by rank. No synthetic source or combined claim. */
export declare function prioritizeReferences<T extends {
    text: string;
}>(query: string, ranked: T[]): T[];
export declare function allReferencesPresent(query: string, visibleText: string): boolean;
