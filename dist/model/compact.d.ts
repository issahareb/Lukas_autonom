import type OpenAI from "openai";
type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type Depth = {
    geschont?: number;
    abZeichen?: number;
};
export declare const COMPACTED_MARKER = "[\u2026gek\u00FCrzt\u2026]";
/** Only ask the application for a reader when a long result ages out.
 * Short exact duplicates refer to an earlier, complete turn-local copy. */
export declare function needsResultReader(messages: readonly Message[], depth?: Depth): boolean;
/** Prepare a disposable view of the transcript. Only tool text changes.
 * Keep call/result ordering, the original inputs, and the newest results.
 * An increased depth can always recover the original text. */
export declare function compactToolResults(messages: Message[], retrievable?: boolean, depth?: Depth): Message[];
/** Characters only. Token counts and billing require provider receipts. */
export declare function charactersSaved(before: Message[], after: Message[]): number;
export { compactToolResults as verdichteWerkzeugErgebnisse, charactersSaved as ersparnis };
export { COMPACTED_MARKER as VERDICHTET_MARKE };
