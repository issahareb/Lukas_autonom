import type { ModelProfile } from "./model-router.js";
export type AutoProvider = "openai" | "anthropic" | "google" | "local";
export type AutoCatalog = Array<{
    id: AutoProvider;
    verbunden: boolean;
    modelle: Array<{
        id: string;
    }>;
}>;
export type AutoChoice = Partial<Record<ModelProfile, string>>;
type Tier = "klein" | "mittel" | "gross" | "premium";
export declare function tier(id: string): Tier;
/** Version number from the name: "gpt-6.3-luna" -> [6,3], "claude-opus-4-6" ->[4,6]. */
export declare function version(id: string): number[];
/** If one model of the first connected provider with model list is selected for each task. */
export declare function automaticChoice(catalog: AutoCatalog, preferred?: AutoProvider): AutoChoice;
export declare function setAutoChoice(choice: AutoChoice): void;
export declare function autoChoiceNow(): AutoChoice;
export type { AutoProvider as AutoAnbieter };
export type { AutoCatalog as AutoKatalog };
export type { AutoChoice as AutoWahl };
export { tier as stufe };
export { automaticChoice as automatischeWahl };
export { setAutoChoice as setzeAutoWahl };
export { autoChoiceNow as autoWahlJetzt };
