import { type LukasProvider, type ModelRoute } from "./model-router.js";
import { type AutoCatalog } from "./auto-selection.js";
/** Only a deliberate "false" turns it off. */
export declare function setEscalationAllowed(value: unknown): void;
export type ModelSwitch = {
    zeit: string;
    von: string;
    nach: string;
    grund: string;
    anbieterGewechselt: boolean;
};
/** Last model change, latest first. */
export declare function modelSwitchLog(): readonly ModelSwitch[];
/** Additional report to the outside (e.g. to the server log). */
export declare function atModelSwitch(f: ((w: ModelSwitch) => void) | null): void;
export declare function emptyModelSwitchLog(): void;
/** The strongest model per connected provider: Premium, otherwise the latest big one. */
export declare function premiumCandidates(catalog: AutoCatalog): Partial<Record<LukasProvider, string>>;
export declare function setPremiumCandidates(k: Partial<Record<LukasProvider, string>>): void;
export declare function premiumCandidatesNow(): Partial<Record<LukasProvider, string>>;
export type Difficulty = {
    /** Rounds in a row in which tools failed. */
    fehlrunden?: number;
    /** How often the server had to "work on" */
    weiterHinweise?: number;
    /** Current round of this move. */
    runde?: number;
};
export declare const ESCALATION_FROM_FAILED_ROUNDS = 2;
export declare const ESCALATION_FROM_ROUND = 25;
/** Why escalate – or zero, if the task is not (yet) difficult. */
export declare function escalationReason(s: Difficulty): string | null;
/**
 * Strongest permitted route for a hard-looking task. The own provider comes first (same tool format,
 * same cache), then the other connected ones. null: turned off, no reason, already premium or nothing stronger.
 */
export declare function escalatedRoute(route: ModelRoute, s: Difficulty, category?: string): ModelRoute | null;
export { setEscalationAllowed as setzeEskalationErlaubt };
export type { ModelSwitch as ModellWechsel };
export { modelSwitchLog as modellWechselProtokoll };
export { atModelSwitch as beiModellWechsel };
export { emptyModelSwitchLog as leereModellWechselProtokoll };
export { premiumCandidates as premiumKandidaten };
export { setPremiumCandidates as setzePremiumKandidaten };
export { premiumCandidatesNow as premiumKandidatenJetzt };
export type { Difficulty as Schwierigkeit };
export { ESCALATION_FROM_FAILED_ROUNDS as ESKALATION_AB_FEHLRUNDEN };
export { ESCALATION_FROM_ROUND as ESKALATION_AB_RUNDE };
export { escalationReason as eskalationsGrund };
export { escalatedRoute as eskalierteRoute };
