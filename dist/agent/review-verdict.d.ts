export declare function reviewVerdict<K extends string>(raw: string, allowed: Record<K, string>): {
    pass: boolean;
    reason: "incomplete" | "ok" | "unsupported" | "contradiction";
    routine: K[];
};
export declare function reviewComplete(reason: string | null): boolean;
