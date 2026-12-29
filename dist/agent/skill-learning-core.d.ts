export type Step = {
    tool: string;
    input?: string;
    result?: string;
    ok: boolean;
};
export type Run = {
    messageId: number;
    requestId?: number;
    conversationId: number;
    aufgabe: string;
    schritte: Step[];
    bewertung?: boolean;
};
export declare function successful(l: Run): boolean;
/** What tools did the run need? Sorted, without noise. */
export declare function signature(l: Run): string;
/** Read skills of a run (from the shortened arguments of skill_lesen). */
export declare function readSkills(l: Run): string[];
export type Group = {
    signatur: string;
    laeufe: Run[];
};
/** Potential patterns, never promoted from the trace alone. */
export declare function groups(runs: Run[], known?: Set<string>): Group[];
export type Summary = {
    erfolge: number;
    fehlschlaege: number;
};
export declare function taskFingerprint(text: string): string;
export declare function sourceExampleKeys(source: Record<string, unknown>): ReadonlySet<string> | null;
export declare function summaries(runs: Run[], exclusions?: ReadonlyMap<string, ReadonlySet<string> | null>): Map<string, Summary>;
/** What will become of a skill in probation or active? zero = remains. */
export declare function nextStatus(status: string, b: Summary): "aktiv" | "entwurf" | null;
/** Decline: active skill, often used, usually without success. */
export declare function weak(b: Summary): boolean;
export declare function withoutSecrets(text: string): string;
/** Warnings for the operator. Don't block anything: the skill remains a draft anyway. */
export declare function checkGuide(text: string): string[];
export type SkillMd = {
    name: string;
    beschreibung: string;
    anleitung: string;
};
export declare function parseSkillMd(raw: string): SkillMd;
/** github.com/…/blob/… → raw.githubusercontent.com/…; Ordner → SKILL.md darin. */
export declare function rawUrl(url: string): string;
export declare function guideFromJson(j: Record<string, unknown>): {
    name: string;
    beschreibung: string;
    anleitung: string;
} | null;
export type { Step as Schritt };
export type { Run as Lauf };
export { successful as erfolgreich };
export { signature as signatur };
export { readSkills as gelesenSkills };
export type { Group as Gruppe };
export { groups as gruppen };
export type { Summary as Bilanz };
export { summaries as bilanzen };
export { nextStatus as naechsterStatus };
export { weak as schwach };
export { withoutSecrets as ohneGeheimnisse };
export { checkGuide as pruefeAnleitung };
export { rawUrl as rohUrl };
export { guideFromJson as anleitungAusJson };
