import type OpenAI from "openai";
/**
 * Everything stays permanently in DB/Memory. Only if a thread becomes larger than the active model
 * window, a suffix is packed for THIS model call. The current turn always stays in; old relevant
 * positions already come back from the original archive via buildSystemPrompt -> memoryContextFor.
 */
export declare function fitLukasContext(messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[], factor?: number): OpenAI.Chat.Completions.ChatCompletionMessageParam[];
/** Like fitLukasContext, but additionally reports how many messages have been omitted. */
export declare function fitContextWithStats(messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[], factor?: number): {
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
    weggelassen: number;
};
export declare function moveDynamicContextAfterHistory(messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[], separator: string): OpenAI.Chat.Completions.ChatCompletionMessageParam[];
export { fitContextWithStats as passeKontextAn };
export { moveDynamicContextAfterHistory as wechselndenTeilHinterVerlauf };
