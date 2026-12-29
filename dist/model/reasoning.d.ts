import type { LukasProvider, ModelProfile, ModelRoute } from "./model-router.js";
export declare const EFFORTS: readonly ["low", "medium", "high", "xhigh", "max"];
export type Effort = (typeof EFFORTS)[number];
export type ReasoningLevels = {
    efforts: Effort[]; /** Claude: thinking runs as "adaptive". */
    adaptive?: boolean;
};
export declare function isEffort(value: unknown): value is Effort;
/** Replaces what is known about one provider. An empty list keeps the last known state. */
export declare function setReasoningLevels(provider: LukasProvider, entries: Array<[string, ReasoningLevels]>): void;
export declare function reasoningLevels(route: Pick<ModelRoute, "provider" | "model">): ReasoningLevels;
/** Anthropic: GET /v1/models reports each level under capabilities. */
export declare function levelsFromAnthropic(capabilities: any): ReasoningLevels;
/** OpenRouter: null means every level is accepted, a missing list means there is nothing to choose. */
export declare function levelsFromOpenRouter(reasoning: any): ReasoningLevels;
/** The wanted level, or the closest one below it that the model accepts. */
export declare function fitEffort(wanted: string | undefined, available: readonly Effort[]): Effort | undefined;
/** Automatic: the task decides, and repeated failures raise it. */
export declare function effortForTask(profile: ModelProfile, failedRounds?: number): Effort;
