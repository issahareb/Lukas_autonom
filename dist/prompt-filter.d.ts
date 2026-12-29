type Filter = (text: string) => string;
export declare function setPromptFilter(f: Filter | null): void;
export declare function filterText(text: string): string;
/** Messages and tool definitions in one go, unchanged when nothing is done. */
export declare function filterCall<M extends {
    content?: unknown;
}, T>(messages: M[], tools?: T[]): {
    messages: M[];
    tools?: T[];
};
export { setPromptFilter as setzePromptFilter };
export { filterText as filtereText };
export { filterCall as filtereAufruf };
