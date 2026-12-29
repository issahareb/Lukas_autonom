export type HoldReceipt = {
    accountRef: string;
    spendAttemptId: string;
    heldMicros: number;
};
export type CaptureHold = (hold: HoldReceipt) => void;
/** Never use credentials as an account identifier or convert a bigint ID to a float. */
export declare function holdReceipt(account: string, row: {
    id: string;
    reserved_microusd: string;
}): HoldReceipt;
