/**
 * The AGPL application displays the creator in its interface and prompts
 * under the repository NOTICE. Standalone Apache-2.0 Core users follow
 * lib/lukas-core/LICENSE and NOTICE, with no UI or prompt requirement.
 */
export declare const AUTHOR: Readonly<{
    name: "Issa Hareb";
    portfolio: "https://issahareb.me";
    portfolioKurz: "issahareb.me";
}>;
/** Display in surface and device. */
export declare const AUTHOR_LINE: string;
/** Is the operator set up also the author? */
export declare function isAuthor(operatorName: string | null | undefined): boolean;
/**
 * Consciously short and stable (prompt cache): one version for all canals, obtained only around the
 * sentence for the session of the author himself.
 */
export declare function authorHint(opts?: {
    betreiberName?: string | null;
    privat?: boolean;
    language?: "en" | "de";
}): string;
export { AUTHOR as URHEBER };
export { AUTHOR_LINE as URHEBER_ZEILE };
export { isAuthor as istUrheber };
export { authorHint as urheberHinweis };
