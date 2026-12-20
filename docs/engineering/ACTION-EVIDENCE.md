# Action evidence and recovery

## Before enabling an order channel

The Personal installation has one owner. A purchase requires an R3 single-use dashboard decision for one durable conversation or job, the complete reviewed input and the provider contract when present. PostgreSQL creates the intent ID and a provider key. Each dispatch gets a separate attempt ID. An unresolved order blocks a revised order in that scope and equivalent baskets in other scopes. Memo changes cannot release the hold. The original exact fingerprints remain readable during upgrades. A second intentional purchase after completion still requires a new decision.

The optional provider contract is **off by default**. It supports one operator-pinned MCP endpoint. An arbitrary MCP integration may implement side effects under different names. Only the recognized [purchase operations](../../lib/lukas-core/src/agent/action-ledger.ts) receive these purchase-specific interlocks. Keep other writing tools unselected or disabled. On unbound recognized purchases the owner can still authorize a generic operation. A generic response remains unconfirmed and requires manual review.

1. Pause outgoing work, back up PostgreSQL and apply the additive migrations through `0028`. Drain older writers. Review old unresolved actions, including orders submitted before memo normalization. Do not retry by changing labels or tool names.
2. Test the connector offline first. The merchant must durably enforce idempotency per account and provider key, reject a mismatched account before execution, preserve results across reconnection and guarantee that a final absence precludes later acceptance. Keep the adapter disabled if those guarantees are missing.
3. In the authenticated MCP setup connect the unique server and select both `order` and `get_order_status`. Use an account-specific, least-privilege bearer token stored by the connection manager. The purchase client does not refresh credentials, follow redirects or negotiate legacy SSE. Renew a revoked or expired credential separately.
4. Only after verifying these properties, configure `LUKAS_PURCHASE_ADAPTER` as a single JSON object in the server environment. The example uses a reserved test domain. Never include a secret in the URL or this variable.

```json
{"version":1,"server":"grocer","url":"https://shop.example.invalid/mcp","merchant":"store-17","account":"buyer-1","tool":"order","statusTool":"get_order_status"}
```

5. Inspect the complete dashboard review, including the destination, account, currency and total in minor units. Test a disposable merchant account before enabling live writes. Removing the variable disables verified lookup. Also disable the MCP connection and pause dispatch before rollback. Retain the database records and use a version that enforces the holds.

## Wire contract and proof

A permitted order carries `sku`, positive integer `quantity`, `unit`, integer `amountMinor` for the entire order, three uppercase currency letters and an optional memo. Identifiers use the restricted syntax in [order-proof.ts](../../lib/lukas-core/src/agent/order-proof.ts). The adapter supplies the merchant and account, version 1, `intentId`, `attemptId`, `providerKey` and `payloadHash`. Only a structured authenticated response can confirm the effect. It must echo all bound fields except the optional memo, and carry a millisecond `observedAt` within five minutes of the local clock with at most five seconds of future skew.

| Evidence | Operator action |
| --- | --- |
| `status=applied`, `final=true` and a valid `reference` | Record the provider reference. Do not repeat. |
| `status=absent`, `final=true` and no reference on a status **read** | One new exact approval can reuse the intent and provider key with a different attempt ID. The status check itself never writes to the merchant. |
| Missing, stale, provisional or unreadable response | Keep the action on hold. Use the dashboard status check if available. |
| Conflicting fields or an unexpected final verdict | Check with the merchant manually. |
| Exhausted or expired lookup window | Review externally. Clearing the hold alone never asserts success or dispatches anything. |

The owner can request up to three reads in the first 24 hours through `POST /api/lukas/aktionen/{id}/check-status`. Each request holds a 30-second lease. A superseded response cannot change an outcome. Reads send only version, merchant, account and the three identifiers. A write response that claims absence is inconclusive. An emergency stop prevents the lookup. The contract is a trust requirement on the provider. These checks cannot establish that a dishonest provider performed its obligations.

## Existing channels

A durable SMTP acknowledgement binds to the matching action ID and delivery fingerprint. After an interrupted local close it proves server acceptance only. A matching subject or a successful write to an unrelated outbox row cannot prove delivery. Enterprise ClickUp proposals have their own user-bound decision and attempt IDs. An ambiguous timeout, server error or successful response without a task ID needs manual review. There is no generic remote query or safe automatic retry for those channels.

## Offline verification

Run `node --import tsx artifacts/api-server/bench/regression/order-proof.mjs` and `provider-proof.mjs` in the same directory. With `ADMIN_DATABASE_URL` pointing to a disposable loopback PostgreSQL instance, run the sibling scripts `intents-sql.mjs`, `outcomes-sql.mjs`, `order-channel.mjs` and `delivery-proof-sql.mjs` with Node. The last group creates and drops isolated test databases. The MCP client uses an intercepted transport. These tests spend no model credit and certify no live merchant.
