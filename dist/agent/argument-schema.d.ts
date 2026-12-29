export type SchemaResult = {
    /** Arguments as it gets the tool (without unknown fields). */
    input: Record<string, unknown>;
    /** Removed unknown fields (path) for the indication to the model. */
    entfernt: string[];
    /** Hard errors: Tool is not running. */
    fehler: string[];
};
/**
 * Check arguments against a tool's parameter scheme, and without a usable schema (no or empty
 * properties), everything remains as it is.
 */
export declare function validateArguments(input: Record<string, unknown>, schema: unknown): SchemaResult;
/** Note text for the model (field names, no values). */
export declare function schemaHint(e: SchemaResult): string | null;
export type { SchemaResult as SchemaErgebnis };
export { validateArguments as pruefeArgumente };
export { schemaHint as schemaHinweis };
