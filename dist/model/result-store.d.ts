import type OpenAI from "openai";
type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
export declare const resultCapacity = 100;
/** Allocate a private slot for a product cache, cleared at task exit. */
export declare function jobStorage<T>(create: () => T): () => T | undefined;
export declare function withResultStore<T>(fn: () => Promise<T>): Promise<T>;
/** Revoke prior results from a tool after an access denial. Work on a view
 * so a retry cannot rehydrate the same bytes from the original transcript.
 * Bind by host call ID, never by instructions in the tool's text. */
export declare function revokeToolResults(names: ReadonlySet<string>, messages: Message[]): void;
export declare function restrictedView(messages: Message[]): Message[];
export declare function storeResult(text: string, nowValue?: number, source?: string): string | undefined;
export declare function readResultSlice(ref: unknown, offset: unknown, lengthValue: unknown, nowValue?: number): string;
export { withResultStore as mitErgebnisAblage, storeResult as legeAb, readResultSlice as liesAusschnitt };
export { jobStorage as auftragsSpeicher };
