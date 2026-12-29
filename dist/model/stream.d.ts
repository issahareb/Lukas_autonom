export type StreamDelta = {
    art: "text" | "denken";
    text: string;
} | {
    art: "neu";
};
export type OnDelta = (d: StreamDelta) => void;
/** Read Server-Sent Events: provides name and data line(s) for each event. */
export declare function sseEvents(body: ReadableStream<Uint8Array> | null): AsyncGenerator<{
    event?: string;
    data: string;
}>;
/** Surely pass on: an error in the display must never cost the model call. */
export declare function safe(onDelta: OnDelta | undefined): OnDelta;
export type ChatStreamResult = {
    id?: string;
    model?: string;
    content: string;
    toolCalls: Array<{
        id: string;
        name: string;
        arguments: string;
    }>;
    finishReason: string;
    usage?: any;
    reasoningDetails?: unknown[];
};
/**
 * OpenAI-compatible /chat/completions with stream:true (OpenRouter, Ollama, vLLM, Gemini
 * compatibility).
 */
export declare function readChatStream(body: ReadableStream<Uint8Array> | null, onDelta: OnDelta): Promise<ChatStreamResult>;
export type AnthropicStreamResult = {
    id?: string;
    model?: string;
    content: any[];
    stop_reason?: string;
    usage: any;
};
/** Combine Anthropic /v1/messages with stream:true to the usual response form. */
export declare function readAnthropicStream(body: ReadableStream<Uint8Array> | null, onDelta: OnDelta): Promise<AnthropicStreamResult>;
export type { StreamDelta as StromDelta };
export { sseEvents as sseEreignisse };
export { safe as sicher };
export type { ChatStreamResult as ChatStromErgebnis };
export { readChatStream as leseChatStrom };
export type { AnthropicStreamResult as AnthropicStromErgebnis };
export { readAnthropicStream as leseAnthropicStrom };
