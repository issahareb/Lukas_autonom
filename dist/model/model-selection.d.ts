export declare const CHOICE_SLOTS: readonly ["haupt", "fast", "general", "reasoning", "code", "vision", "long_context", "voice"];
export type ChoiceSlot = (typeof CHOICE_SLOTS)[number];
export type ModelChoice = Partial<Record<ChoiceSlot, string>>;
/** Checks a model specification "provider:modell-id". Empty means "not selected". */
export declare function isModelSpec(spec: unknown): spec is string;
/** Only known places with gullible indication; everything else falls silently away. */
export declare function cleanModelChoice(raw: unknown): ModelChoice;
export declare function setModelChoice(choice: unknown): void;
export declare function modelChoiceNow(): ModelChoice;
export { CHOICE_SLOTS as WAHL_PLAETZE };
export type { ChoiceSlot as WahlPlatz };
export type { ModelChoice as ModellWahl };
export { isModelSpec as istModellSpec };
export { cleanModelChoice as bereinigeModellWahl };
export { setModelChoice as setzeModellWahl };
export { modelChoiceNow as modellWahlJetzt };
