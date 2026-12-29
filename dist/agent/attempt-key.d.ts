/** For per-turn duplicate detection only. Never use as authorization.
 * Sort object keys, retain array order, meaning of strings, and malformed
 * input identity. Store no raw arguments or secrets in the history map.
 */
export declare function attemptKey(call: {
    name: string;
    arguments: string;
}): string;
