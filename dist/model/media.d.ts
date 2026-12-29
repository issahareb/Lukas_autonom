import type OpenAI from "openai";
import type { ModelRoute } from "./model-router.js";
type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type Route = Pick<ModelRoute, "model" | "provider">;
export declare function deniedToolImage(message: Message, denied: ReadonlySet<string>): boolean;
export declare function toolImageMessage(image: {
    quelle: string;
    datenUrl: string;
}): Message;
export declare function toolImageWithSources(image: {
    quelle: string;
    datenUrl: string;
}, sources: readonly string[]): Message;
export declare function onlyTextModel(route: Route): boolean;
export declare function containsMedia(messages: Message[]): boolean;
export declare class MediaError extends Error {
    constructor();
}
export declare const IMAGE_HINT: "Mindestens ein Werkzeugbild konnte vom gewählten Textmodell nicht ausgewertet werden.";
export declare function withImageOmission(answer: string, receivedVisualInput: boolean): string;
export declare function mediaForRoute(route: Route, messages: Message[]): {
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
    hasMedia: boolean;
    omitted: number;
};
export declare function isUnsupportedMediaError(error: unknown): boolean;
export { toolImageMessage as werkzeugbildNachricht };
export { onlyTextModel as nurTextModell };
export { containsMedia as hatMedien };
export { IMAGE_HINT as BILD_HINWEIS };
export { mediaForRoute as medienFuerRoute };
export { isUnsupportedMediaError as unzulaessigeMedien };
export { MediaError as MedienFehler };
