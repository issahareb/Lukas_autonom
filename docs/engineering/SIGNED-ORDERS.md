# Verify a seller's signed order statement

This optional Personal adapter checks a seller's statement against **one
previously approved order**. It addresses a narrow question. Did the holder
of the pinned key attest to this order, account, attempt and outcome? The
statement cannot independently prove delivery, settlement, the accuracy of
the seller's records or the completeness of local history.

The default installation has no purchase adapter. Version 1 retains its
authenticated structured responses. Version 2 requires an Ed25519 signature
on every final confirmation. No other connector inherits this property.
No signing key belongs on a L.U.K.A.S. host, in its database or in an agent
prompt. A valid signature grants no permission to place an order.

## Operator checklist

1. Follow [the purchase prerequisites](ACTION-EVIDENCE.md#before-enabling-an-order-channel).
   The seller must enforce durable idempotency, use account-scoped credentials,
   support the wire format below and guarantee that a final absence precludes
   later acceptance. Test with a disposable seller account first.
2. Pause outbound work and drain outstanding requests. Back up the database.
   Apply migrations through `0032_order_receipts` and check the new nullable
   JSONB column. Existing records stay unsigned. Run the operator's
   [rollback rehearsal](ROLLBACK.md) on an isolated copy.
3. Obtain the public key and key identifier from the merchant through an
   independently authenticated channel. Assign a unique audience per
   installation. In `LUKAS_PURCHASE_ADAPTER` change the version to 2 and
   add `receiptKey`. Replace the placeholder. The example is deliberately
   unusable and points to a reserved domain.

```json
{
  "version": 2,
  "server": "grocer",
  "url": "https://shop.example.invalid/mcp",
  "merchant": "store-17",
  "account": "buyer-1",
  "tool": "order",
  "statusTool": "get_order_status",
  "receiptKey": {
    "kid": "merchant-2026",
    "audience": "installation-3",
    "x": "<base64url of the 32-byte public Ed25519 key, without padding>"
  }
}
```

4. Verify the complete R3 preview, including account, key and endpoint.
   The contract is part of the approval digest. Changing it invalidates a
   pending proof. Pause dispatch, reconcile open orders through the original
   operator-approved channel and retain trusted public key history before a
   rotation. If the key is compromised, stop work and investigate with the
   merchant. Changing to version 1 cannot settle an old version 2 attempt.

## Seller protocol

The order **facts** keep their version 1 schema. This version number is
independent of the adapter configuration. A signed write and its read-only
`get_order_status` use the same facts. Only the write can include a memo.
Both carry a fresh `receiptChallenge` object. The seller must look up its
authoritative account, idempotency key and order record, then independently
check the received facts. Signing an unchecked echo defeats the purpose.

| Field in the challenge | Meaning |
| --- | --- |
| `operation` | The exact requested method, `order` or `get_order_status` |
| `audience` | The configured installation |
| `contractHash` | Lowercase SHA-256 of the canonical adapter configuration, including its public key |
| `nonce` | A fresh server-generated UUID v4 for this single request |
| `requestedAt` | Request time in Unix milliseconds |

Return a single `signedReceipt` string in MCP `structuredContent`. Use compact
JWS with the protected header `{"alg":"Ed25519","kid":"merchant-2026","typ":"lukas-order+jws"}`
for the example key identifier. The payload is `{"challenge":…,"result":…}`.
Echo exactly the challenge for this request. Sign final, authoritative
outcomes only. Parse and validate the merchant's own records before signing.

- `result` contains `version` (1), `merchant`, `account`, `sku`, `quantity`,
  `unit`, `amountMinor`, `currency`, `intentId`, `attemptId`, `providerKey`
  and `payloadHash` from the order binding. Include `final: true`,
  `observedAt` in Unix milliseconds and `status`. For `applied`, also
  supply a valid `reference`. For `absent` omit `reference`.
- Only a signed status **read** can confirm absence. This can permit one
  further exact approval. A second attempt retains the provider key, gets
  a fresh attempt ID and still needs an explicit owner decision. An unsigned
  or missing result supplies no evidence for a retry.
- Encode the header, payload and contract as compact UTF-8 JSON with object
  keys sorted lexicographically at every level. The profile uses ASCII
  field names, identifiers and canonical URLs, safe integers, strings and
  booleans. Use unpadded base64url for all three JWS segments. Extra
  fields, duplicate keys and alternative encodings are rejected.
- The verifier uses the configured key exclusively. It accepts a challenge
  for at most 60 seconds, subject to the shorter transport deadline. An
  observation may predate the challenge or follow verification by at most
  five seconds. The usual [order checks](ACTION-EVIDENCE.md#wire-contract-and-proof)
  also apply. A signed contradiction requires review.

The recorded outcome, provider reference and signed document are committed
in the same conditional PostgreSQL update. A lost or ambiguous reply leaves
the action unresolved. Never resolve a hold by blindly replaying a write.

## Offline review outside the application

A reviewer needs a checkout with the dependencies installed. No service,
database connection, API token or private signing key is required. Obtain
the expected public key, approved order facts and status independently from
the file under review. The file cannot establish its own trust anchor.

1. On a private read-only copy, select the single `signed_receipt` from
   `lukas_action_attempts` by the exact attempt ID. Save that object as
   `receipt.json`. The signed contents are readable. They include account
   and order details. Keep both files out of shared logs and source control.
2. Prepare `expected.json` from your trusted records. Include `contract`
   (exact version 2 object), `binding` (the twelve order fields listed
   above), `operation`, `status` and, for `applied`, `reference`.
   Use the approved payload hash and original provider key. Do not copy
   the expectations or key from the receipt.
3. Run this command from the repository root.

```sh
node --import tsx artifacts/api-server/scripts/verify-order-receipt.mjs expected.json receipt.json
```

Exit 0 confirms a historical signed statement matching those expectations.
Exit 2 means verification failed. Treat any other interruption as inconclusive.
The recorded verification time is local metadata. This check provides no
trusted timestamp, key-revocation history or current execution authority.
Archive original records and independent timestamps separately if required.

## Rehearse locally

The [verifier tests](../../artifacts/api-server/bench/regression/signed-order.mjs)
use ephemeral keys. The [MCP fixture](../../artifacts/api-server/bench/regression/signed-order-mcp.mjs)
intercepts the merchant transport. The [restart fixture](../../artifacts/api-server/bench/regression/signed-order-crash.mjs)
keeps the signing key in a separate synthetic seller process and terminates
the app at four handoff points. For the last two commands set
`ADMIN_DATABASE_URL` to the `postgres` database of a disposable local
PostgreSQL 16 cluster.

```sh
node --import tsx artifacts/api-server/bench/regression/signed-order.mjs
node artifacts/api-server/bench/regression/signed-order-mcp.mjs
node artifacts/api-server/bench/regression/signed-order-crash.mjs
```

These are local compatibility and recovery tests. A real merchant integration
and an independent security audit remain separate work.
