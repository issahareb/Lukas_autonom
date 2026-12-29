export type LukasProvider = "openai" | "anthropic" | "google" | "local";
export type ModelProfile = "fast" | "general" | "reasoning" | "code" | "vision" | "long_context";
export type ModelRoute = {
    provider: LukasProvider;
    model: string;
    profile: ModelProfile;
    reason: string;
};
export type RouteInput = {
    userText: string;
    hasAttachments?: boolean;
    attachmentKinds?: string[];
    usedTools?: string[];
    iteration?: number;
    /** Order for short continuations, without additional classification call. */
    previousUserText?: string;
};
export declare const MODEL_DEFAULTS: Record<ModelProfile, string>;
export type ModelSource = "variable" | "dashboard" | "dashboard_haupt" | "variable_core" | "automatisch" | "standard";
/** Which information applies to a profile and where it comes from (see priority in model choice.ts). */
export declare function profileField(profile: ModelProfile): {
    spec: string;
    quelle: ModelSource;
};
/** Optional output polish (voice) */
export declare function voiceField(): {
    spec: string;
    quelle: ModelSource;
};
export declare const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
/** Own OpenAI-compatible endpoint; without own endpoint, but with OpenRouter key: OpenRouter. */
export declare function localBaseUrl(): string | undefined;
/** Only the canonical HTTPS API can inherit the shared OpenRouter credential. */
export declare function isOpenRouterApi(base: string | undefined): boolean;
export declare function localApiKey(): string | undefined;
export declare function providerAvailable(provider: LukasProvider): boolean;
/** Cheap paths do not automatically escalate to Core/Astra. */
export declare function fallbackRoutes(route: ModelRoute): ModelRoute[];
/** Share continuation handling between model, prompt and tool routing. */
export declare function isTaskContinuation(userText: string): boolean;
export declare function activeRoutingTask(userText: string, previousUserText?: string): string;
/** Find last substantive order before the current message, even after several "continue". */
export declare function previousRoutingTask(history: Array<{
    role: string;
    content?: unknown;
}>, currentText: string): string | undefined;
export declare function routeLukasModel(input: RouteInput): ModelRoute;
/** A model somebody picked by hand. The task still sets the profile, and with it limits and tools. */
export declare function chosenRoute(spec: string, profile: ModelProfile): ModelRoute;
export declare function routeLukasVoiceModel(): ModelRoute;
export declare function directRoute(profile: ModelProfile): ModelRoute;
export declare function modelRoutingSnapshot(): ModelRoute[];
/** Compatibility for external users; use directRoute/callLukasModel internally. */
export declare function directModel(profile?: ModelProfile): string;
export type { ModelSource as ModellQuelle };
export { profileField as profilAngabe };
export { voiceField as stimmAngabe };
