# Action evidence and recovery

## Before enabling an order channel

The Personal installation has one owner. A purchase requires an R3 single-use dashboard decision for one durable conversation or job, the complete reviewed input and the provider contract when present. PostgreSQL creates the intent ID and a provider key. Each dispatch gets a separate attempt ID. An unresolved order blocks a revised order in that scope and equivalent baskets in other scopes. Memo changes cannot release the hold. The original exact fingerprints remain readable during upgrades. A second intentional purchase after completion still requires a new decision.

The optional provider contract is **off by default**. It supports one operator-pinned MCP endpoint. An arbitrary MCP integration may implement side effects under different names. Only the recognized [purchase operations](../../lib/lukas-core/src/agent/action-ledger.ts) receive these purchase-specific interlocks. Keep other writing tools unselected or disabled. On unbound recognized purchases the owner can still authorize a generic operation. A generic response remains unconfirmed and requires manual review.

1. Pause outgoing work, back up PostgreSQL and apply the additive migrations through `0032`. Drain older writers. Review old unresolved actions, including orders submitted before memo normalization. Do not retry by changing labels or tool names.
2. Test the connector offline first. The merchant must durably enforce idempotency per account and provider key, reject a mismatched account before execution, preserve results across reconnection and guarantee that a final absence precludes later acceptance. Keep the adapter disabled if those guarantees are missing.
3. In the authenticated MCP setup connect the unique server and select both `order` and `get_order_status`. Use an account-specific, least-privilege bearer token stored by the connection manager. The purchase client does not refresh credentials, follow redirects or negotiate legacy SSE. Renew a revoked or expired credential separately.
4. Only after verifying these properties, configure `LUKAS_PURCHASE_ADAPTER` as a single JSON object in the server environment. The example uses a reserved test domain. Never include a secret in the URL or this variable.

```json
{"version":1,"server":"grocer","url":"https://shop.example.invalid/mcp","merchant":"store-17","account":"buyer-1","tool":"order","statusTool":"get_order_status"}
```

5. Inspect the complete dashboard review, including the destination, account, currency and total in minor units. Test a disposable merchant account before enabling live writes. Removing the variable disables verified lookup. Also disable the MCP connection and pause dispatch before rollback. Retain the database records and use a version that enforces the holds.

To require an independently verifiable seller statement, see the [version 2 order protocol and offline verifier](SIGNED-ORDERS.md). It requires a compatible merchant and a separately verified public key. Version 1 remains available for existing deployments.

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

## Evidence available to an answer

The Personal dispatcher creates a new receipt book per turn. The server selects the actor and task, creates a fresh step ID and binds a full SHA-256 digest of the tool and input. Only the native adapter can stage evidence for that invocation. A failed or interrupted closure cannot publish it. Receipts expire after 15 minutes. A previous turn, a read tool returning a copy of a receipt, a model-generated ID or an unrelated provider response has no authority in the next answer.

| Channel | Strongest evidence in this path | Limit |
| --- | --- | --- |
| Owner-approved order | Final structured provider response with order reference, merchant, amount, unit, quantity and SKU | Never implies shipment or payment settlement. Unbound MCP text goes to manual review. |
| SMTP | All intended mailboxes accepted and message ID recorded | A partial response records counts and requires review. No automatic resend. |
| ClickSend | Positive single-message acknowledgement with a provider reference | The initial receipt confirms acceptance only. A separate [dashboard check](SMS-DELIVERY.md) can confirm handset delivery. Dashboard and agent share the same hold for ambiguous sends. |
| Twilio or Telnyx call | Dial acknowledgement with a provider call reference | No implication of connection, answer or conversation. |
| Callback | Committed schedule ID, target and date or committed cancellation | A scheduled callback has not yet been dialed. |
| Enterprise ClickUp | An authenticated decision and provider ID committed alongside the original intent, user, attempt, list and payload digest | A model can only submit a proposal. Review history in the installation where the proposal was made. |
| General MCP, browser input, host commands, phone notices | Ledger reservation and tool-specific output | No general claim of a completed transaction. Check the target service. |
| Internal goals, skills, memories and [code proposals](CODE-PROPOSALS.md) | Local state, version or proposal ID | Creating a proposal cannot certify a merge, publication or deployment. |

The English and German wording checks cover common claims. They are a secondary guard with known language and ambiguity limits. A sentence may say something outside the patterns. A delivery event is a separate state. The original SMS or mail tool receipt cannot assert it. Turn receipts do not substitute for the persistent action ledger. A later SMS lookup is stored separately in the message history. It cannot retroactively credit an old turn. An answer correction cannot request another tool effect.

## Offline verification

Run `node --import tsx artifacts/api-server/bench/regression/order-proof.mjs` and `provider-proof.mjs` in the same directory. With `ADMIN_DATABASE_URL` pointing to a disposable loopback PostgreSQL instance, run the sibling scripts `intents-sql.mjs`, `outcomes-sql.mjs`, `order-channel.mjs` and `delivery-proof-sql.mjs` with Node. The last group creates and drops isolated test databases. The MCP client uses an intercepted transport. These tests spend no model credit and certify no live merchant.

Run the sibling scripts `receipt-claims.mjs`, `message-confirmation.mjs` and `typed-receipts.mjs` with `node --import tsx`. The `message-channel.mjs` test also requires disposable PostgreSQL. It simulates a mail server and SMS gateway, including concurrent sends, a partial response, a mismatched destination and an ambiguous acknowledgement.

## Recovery across deployments

The worker records a reservation, links its ID and fingerprint to the active journal step, and commits a guarded handoff before entering the connector. If a link cannot be persisted, execution stops. An active process holds a PostgreSQL session lock. Another worker checks that lock before taking ownership of recovery. The lock requires session affinity, including when a pooler is in front of PostgreSQL.

| Durable state after a process exit | Recovery |
| --- | --- |
| Planned step or reservation proven to be before handoff | No effect is claimed. Missing work still passes through authorization. |
| Handoff without a matching durable acknowledgement | Show one unresolved action. Check the target service before any further attempt. |
| Matching SMTP acceptance or confirmed order recorded before ledger closure | Reconcile only the matching acknowledgement. Keep acceptance distinct from delivery. |
| Completed ledger entry followed by an interrupted work checkpoint | Rebuild the step from the matching ledger entry. Block the same effect during continuation. |
| Missing, foreign or mismatched record | Hold the step for verification. A provider call ID alone is insufficient. |

The journal applies to configured Personal conversation and autonomous job scopes. Starting a separate task can legitimately repeat a completed operation. Existing unresolved-action and delivery holds still apply. The generic fingerprint cannot identify every semantically equivalent command. Legacy records without a phase remain ambiguous after the rolling-upgrade grace period. Recovery does not deliver a universal exactly-once guarantee.

Enterprise keeps the decision and its attempt on the original proposal. A proposal expires 24 hours after creation. Its owner can still decline it and request a new review. A failed operation before dispatch never silently reuses a grant. After handoff a missing provider acknowledgement requires review.

On disposable loopback PostgreSQL, run the following from the repository root with `ADMIN_DATABASE_URL` pointing to the local `postgres` database.

```sh
node artifacts/api-server/bench/regression/resume-actions.mjs
node artifacts/api-server/bench/regression/crash-matrix.mjs
```

The full matrix stops a child with SIGKILL at ten Personal and eleven Enterprise barriers under five recovery schedules. One additional Enterprise stop occurs after the handoff marker is written inside its transaction but before commit. A separate worker inspects a deliberately non-idempotent synthetic target and the persisted decisions. CI runs the 21-case concurrent subset with `--smoke`. These internal checks use no provider accounts.

## Cloud and Personal execution journal

Cloud stores chat and scheduled memory actions in `chat_actions`, computer operations in `project_runs` and newsletter handoffs in `news_sent`. Personal extends `lukas_aktionen` with execution and attempt identifiers, target and input digests, the effect key and an observation. Neither the model's call ID nor the wording of a progress message is a credential. The logical task and step refer to durable work. A separate, newly authorized operation gets a fresh execution and attempt. A model change does not clear an outstanding reservation.

The record is owned by the account or the single Personal installation. Removing a Cloud conversation detaches the pointer and preserves the hold. Use the iOS action journal or authenticated `GET /api/lukas/aktionen/offen` for pending decisions. The resolution request must include the displayed revision, tool and one of `done` or `absent`. Leave undecided items open. Manual observations are distinct from provider evidence. Recording one never dispatches an operation or grants consent. Locked conversations stay private. Newsletter review is restricted to the operator.

| Channel | Meaning of the evidence |
| --- | --- |
| Outbound call and callback | The provider accepted a specific call for the matching execution and destination. Connection, conversation and business outcome require separate evidence. |
| Email and newsletter | SMTP acceptance concerns a particular submission. A partial response, a lost reply and confirmed rejection must not be counted as full acceptance. Legacy newsletter rows lack this distinction. |
| Browser and MCP | A service envelope authenticates a browser response. A trace or connector return alone cannot establish that an external business operation succeeded. Keep ambiguous effects on hold. |
| Computer | Match the account, selected workspace, project, operation and run. A recorded process exit describes the command. Neither an exit code nor terminal output proves a remote change succeeded. Reattach only to the same live terminal when possible. |
| Autonomous work | Link each handoff to the durable step before dispatch. Restore matching receipts and wait for an active project. Scheduled Cloud memory writes and their receipts share the run lock and database transaction. |

The journal hashes support matching and consistency within a trusted database. Browser and computer transport authentication uses the existing service secret. Protect database access and service credentials separately. Equivalent free-form scripts and arbitrarily rewritten requests cannot in general be identified as the same effect. There is no universal exactly-once guarantee.

### Rollout and external reads

Personal needs migration `0061_action_evidence` after `0060_active_chats`. Cloud needs the updated startup schema, including the account foreign key and nullable conversation pointer. Upgrade the browser service before enabling clients that require execution envelopes. Keep older ambiguous records on hold when a typed outcome is unavailable.

Routine recovery uses stored acknowledgements. A pinned purchase contract may additionally opt into `LUKAS_AUTO_ORDER_EVIDENCE=true` on Personal. The default is off. This uses the first of the existing three status lookups after at least one minute, within the original 24-hour window. The other lookups remain manual. Enabling this may contact an external service. No recovery path may infer permission to resend from a missing acknowledgement.
