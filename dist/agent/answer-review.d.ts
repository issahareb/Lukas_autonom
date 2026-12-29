/** The caller supplies independent validators. A proposal cannot score
 * itself. A tie, invalid response or provider failure leaves the best intact.
 * This module schedules no work and confers no permission to call tools. */
export declare function createAnswerReview(problems: (text: string) => readonly string[], score: (text: string) => number): Readonly<{
    observe: (text: string) => void;
    takeAttempt: (authorized: boolean) => boolean;
    result: () => Readonly<{
        status: "accepted";
        text: string;
        score: number;
    }> | Readonly<{
        status: "incomplete";
    }>;
}>;
export declare function canPolish(draft: string): boolean;
export declare function keepFaithfulRewrite(draft: string, polish: string): string;
