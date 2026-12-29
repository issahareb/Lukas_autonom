export type SellerKey = Readonly<{
    kid: string;
    audience: string;
    x: string;
}>;
type OrderAdapter = {
    server: string;
    url: string;
    merchant: string;
    account: string;
    tool: "order";
    statusTool: "get_order_status";
};
export type OrderContract = Readonly<OrderAdapter & ({
    version: 1;
} | {
    version: 2;
    receiptKey: SellerKey;
})>;
type Attempt = Readonly<{
    intentId: string;
    attemptId: string;
    providerKey: string;
    payloadHash: string;
}>;
export type OrderBinding = Attempt & Readonly<{
    version: 1;
    merchant: string;
    account: string;
    sku: string;
    quantity: number;
    unit: string;
    amountMinor: number;
    currency: string;
}>;
export type OrderVerdict = {
    status: "applied";
    reference: string;
} | {
    status: "absent" | "pending" | "disputed";
};
export declare function purchaseContract(config?: string): OrderContract | null;
export declare function contractHash(contract: OrderContract | null): string | null;
export declare function orderFacts(contract: OrderContract, input: unknown, attempt: Attempt): OrderBinding;
/** Only an authenticated structured response for the complete binding may
 * close an order. Empty, stale and provisional records never enable replay. */
export declare function checkOrder(binding: OrderBinding, proof: unknown, now?: number): OrderVerdict;
export {};
