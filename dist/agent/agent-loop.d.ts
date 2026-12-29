/** Absolute limit on tool rounds in one turn. */
export declare const EMERGENCY_BRAKE: number;
export type Hint = {
    role: "system";
    content: string;
};
export declare class AgentLoop {
    #private;
    private seenCounts;
    private warned;
    private callsByTool;
    private tokens;
    private budgetWarningSent;
    private roundIndex;
    /** @deprecated Use startedAt. */
    readonly begonnen: number;
    private readonly duration;
    private checkpoint;
    private lastContinuation?;
    constructor(language?: "de" | "en");
    get startedAt(): number;
    get usedTokens(): number;
    get roundCount(): number;
    /** Record input and output tokens once after each model response. */
    recordUsage(usage?: {
        inputTokens: number;
        outputTokens: number;
    } | {
        rein: number;
        raus: number;
    }): void;
    /** The higher of the elapsed-time and token fractions. A value of 1 triggers a warning. */
    budgetFraction(): number;
    canContinue(): boolean;
    stopReason(): string | null;
    nextRound(): number;
    hitRoundLimit(): boolean;
    /** Emit advisory hints only when a threshold is crossed. */
    hints(calls: Array<{
        name: string;
        arguments: string;
    }>): Hint[];
    remainingMs(): number;
    allowContinuation(text: string): boolean;
    /** @deprecated Use recordUsage. */
    verbucht(usage?: {
        rein: number;
        raus: number;
    }): void;
    /** @deprecated Use usedTokens. */
    get verbrauchteTokens(): number;
    /** @deprecated Use budgetFraction. */
    budgetAnteil(): number;
    /** @deprecated Use canContinue. */
    darfWeiter(): boolean;
    /** @deprecated Use stopReason. */
    abbruchGrund(): string | null;
    /** @deprecated Use nextRound. */
    naechsteRunde(): number;
    /** @deprecated Use roundCount. */
    get rundenZahl(): number;
    /** @deprecated Use hints. */
    hinweise(calls: Array<{
        name: string;
        arguments: string;
    }>): Hint[];
    /** @deprecated Use hitRoundLimit. */
    notbremseGriff(): boolean;
}
export { AgentLoop as Arbeitsschleife };
export { EMERGENCY_BRAKE as NOTBREMSE };
export type { Hint as Hinweis };
