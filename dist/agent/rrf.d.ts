export declare function rrf<T extends string | number>(rankedLists: T[][], k?: number): Map<T, number>;
/** 0..1 based on the best possible result (place 1 in all lists). */
export declare function rrfNormalized<T extends string | number>(rankedLists: T[][], k?: number): Map<T, number>;
export { rrfNormalized as rrfNormiert };
