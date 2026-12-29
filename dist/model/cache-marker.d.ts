export declare const CACHE_SEPARATOR = "<<<LUKAS_CACHE_TRENNER>>>";
/** Removes the brand — for any way that needs the prompt as ONE text. */
export declare function withoutSeparator(text: string): string;
export type SystemBlock = {
    type: "text";
    text: string;
    cache_control: {
        type: "ephemeral";
    };
};
/**
 * Breaking the system prompt into the block that Anthropic gets. THE COMPATIBILITY THAT IT APPLIES:
 * two prompts that differ only behind the brand must give a BYTE-LIKE first block. Only then
 * Anthropic will find the prefix again next time. Everything else here — the number of blocks, the
 * order — follows from this. This is the old behavior and for short prompts (sub-employees, public
 * widget) also the right one: there is no stable part that was worth separating. Empty blocks never
 * arise — Anthropic rejects them, and a prompt that ends right on the brand is a completely normal
 * case.
 */
export declare function systemBlocks(system: string): SystemBlock[];
export { CACHE_SEPARATOR as CACHE_TRENNER };
export { withoutSeparator as ohneTrenner };
export { systemBlocks as systemBloecke };
