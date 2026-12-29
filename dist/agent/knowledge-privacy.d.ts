export declare function withoutPersonalKnowledge<T>(work: () => T): T;
export declare function privateKnowledgeAllowed(): boolean;
/** Minimise recall, embeddings and procedure examples independently from the
 * explicit archive. This is a conservative filter, not an arbitrary-secret detector. */
export declare function cleanKnowledge(text: string): string;
