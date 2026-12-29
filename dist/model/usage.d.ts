/** Native Converse and Anthropic report cache buckets beside fresh input.
 * OpenAI and LiteLLM include them in the prompt total, even if LiteLLM
 * also emits Anthropic aliases. Never add those aliases twice. */
export declare function normalizeUsage(usage: any): {
    total: number;
    receipt: {
        eingabe: number;
        ausgabe: number;
        cacheLesen: number | null;
        cacheSchreiben: number | null;
    };
} | undefined;
