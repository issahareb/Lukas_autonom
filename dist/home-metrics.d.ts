export type Feed = "revenue" | "campaigns";
export type Snapshot = {
    currency: string;
    from: string;
    to: string;
    rows: number;
    cents: number;
    daily: {
        date: string;
        cents: number;
    }[];
    campaigns?: {
        name: string;
        cents: number;
        clicks: number;
        conversions: number;
    }[];
};
export declare class InvalidReport extends Error {
    code: string;
    row: number;
    constructor(code: string, row?: number);
}
export declare function summarize(feed: Feed, raw: string): Snapshot;
