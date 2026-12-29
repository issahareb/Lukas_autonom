import type OpenAI from "openai";
type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
export declare function messageTextChars(messages: readonly Message[]): number;
/** Bounded navigational hints, never a success receipt, trusted fact or command.
 * Keep source order, prefer the latest occurrence per kind and make the UTF-16
 * offsets usable with the same original string as the task-local reader. */
export declare function contextAnchors(text: string, start: number, end: number, max?: number): string;
export {};
