# Shared workflows and monthly allocation

This change builds on #261. The service installs the additive schema under its startup migration lock. Deploy the server before enabling the associated client features. Review the existing privacy notice, ownership configuration, cost ledger and moderation operations before rollout.

## Skills and safety

A proposed revision uses the skill actually associated with the completed response. Semantic selection remains available for other lessons. The teacher decides novelty and success. Enabling automatic improvement is separate consent per original private skill. Automatic updates require the same recorded revision, the same evidence, current ownership, an active account and no sharing token. Auto review is initiated by the interactive client's existing suggestion flow. Scheduled jobs do not train a background worker. Neither link sharing nor importing authorizes updates or actions. Restoring any of the last 20 private snapshots creates a new revision, pauses automation and revokes existing links. Copies remain independent. Per-version positive counts start again. Older use dates inform optional local reminders.

Under /api/cloud/learned, GET /catalog?q= searches at most 100 results per response. Public submissions and older unapproved listings await operator review. Links remain unlisted. Reports hide a template for the reporter, blocks exclude that creator from authenticated previews, search and copying. A person with a valid unlisted URL can still open the anonymous page. A block does not retract a URL. GET /owner/queue returns the next 100 submissions and reports. The verified owner can approve, withdraw a token or suspend all sharing by the creator. A suspension affects sharing only. Resolve appeals by an authorized operator removing the matching suspension in a reviewed administrative transaction. Removed tokens never reactivate. GET /owner/outcomes uses the same verified email check as owner invitations. No client-supplied role is trusted.

## Recommendations and measurement

A revocable 30-day code is redeemable once by a newer account within its first seven days before buying. The creator must predate the recipient. Successful redemption consumes the code atomically. Rejected claims leave it usable. Issue a new code for the next recipient. Codes are limited to 20 accepted referrals per creator in 30 days. Both accounts receive a temporary 5% Instant allowance boost per active referral, capped at three simultaneous boosts. The Free day and week windows scale by that fraction. Paid plans protect the additional Instant amount from strong-model spend. Benefits last at most 30 days from the original in-window purchase, ending on expiry or revocation. No cash, no transfer and no grant of a plan. The signed production receipt must include a positive price and a valid original purchase date. Trials and partial historical data need separate reconciliation. No rewards for reviews. Existing tester invitations and pricing are unchanged.

The dashboard covers still-existing accounts registered during the most recent 90 days since measurement began. It counts only interactive requests on day zero and the exact 24-hour windows at days 1, 7 and 30. Only matured cohorts are included in each denominator. Conversion is a first qualifying, nonrevoked production purchase within 30 days of account creation. A deleted account or deleted conversation can lower retrospective figures. This does not measure causal uplift, prompt impressions or lifetime value.

## Operator computer budget

A redeemed Pro/Max invitation or a temporary plan bound to the verified account
can fund computer operations from a separate operator allowance. The effective
entitlement decides who pays. An equal or higher purchase takes precedence.
Free, guests and permanent grants receive no access to this allowance.

- Each replica must use the same `LUKAS_CLOUD_TEST_COMPUTER_MICROS` setting.
  One UTC calendar month has at most 5 USD for **all** eligible accounts combined.
  The setting accepts an integer from 0 to 5000000 micro-USD and defaults to
  5,000,000. Zero stops new sponsored reservations. Invalid settings fail closed.
- The limit applies in all pool modes, including `off`, and survives process
  restarts. It covers the computer part of IDE, chat and skill operations.
  Messages, model calls, web searches and videos keep their ordinary rules.
  The invitation issuance budget and the account's own plan limits still apply.
- The same database lock protects admission and settlement. The reservation
  includes idle time. Unresolved charges and risks count against the allowance
  across months. A later invoice correction is recorded in full even when it
  exceeds the estimate. A service-side admission limit cannot cap the provider's
  final invoice, storage charges or an outage during shutdown.
- The owner report includes `operatorComputerMicros` with the limit, booked
  spend, pending work, risk and balance. The activity `operator-computer`
  appears once in total real costs. Its charges contribute no subscription
  revenue, pool debt, paid customer average, demand or prelaunch consumption.
  Existing charges keep their original funding source.
- Once the balance cannot cover another reservation, the IDE returns HTTP 429
  with reason `shared`. A depleted plan uses `monthly`. Neither condition
  permits drawing on another budget.

## Budget rollout

- The default remains `off`. All processes must agree on `LUKAS_POOL_MODE` and a conservative `LUKAS_POOL_USD_PER_EUR` (USD per EUR, 0.1–10). Shadow mode reports without restricting admission. Neither exchange rates nor invoices are fetched. Code review does not change deployed settings.
- In `auto` a qualifying purchase latches activation in the same transaction, even if nobody requests paid work. A buyer must own a signed, positive, current Production transaction, without revocation and with an account, price, currency, dates and transaction ID. A grace period, free trial, invitation, grant or sandbox subscription does not fund the pool. Reprocess current signed receipts before enabling it. An active Production record missing proof blocks the prelaunch allowance. A zero-buyer installation after activation stays closed across restarts. Explicit `enforce` has no prelaunch allowance.
- Before activation `auto` allows at most `LUKAS_POOL_PRELAUNCH_MICROS` micro-USD in pool-funded work (integer, default zero). Pending, estimated and final charges consume the allowance. Outstanding costs debit the initial funding once. Existing per-plan restrictions still apply. Local routes marked unpaid do not require cash admission.
- One paid service month contributes EUR 8 with 10% held back. An annual receipt has twelve slots anchored at the original UTC purchase timestamp. Overlaps and restores reuse funding. Ordinary non-renewal keeps coverage through the paid end. A refund invalidates its funding and reallocates any uncovered cost before the next admission. The UTC month is a reporting boundary only. Plan quotas remain a separate upper bound.
- The ledger debits the member's available slot first and then other active slots in expiry order. Each reservation remembers its debits. Expiry retires unused room. Replacing a hold posts the net difference, including when a final invoice arrives in another calendar month. Actual excess that cannot be funded is carried forward once. An absent provider outcome retains its hold. The pricing unit stays micro-USD. The conservative lowest opening/configured/reconciled rate across live contributions applies to admission. The owner screen reports service commitments separately from UTC bookings, open prior months at their respective rates, pending amounts and risk.
- Each other active member retains 75% of their ordinary share less usage. For simultaneous demand above the baseline the worker publishes interest before acquiring the common lock. The initial collection period is 12 ms and interest expires after 30 seconds. Distinct active claimants divide unprotected room after accounting for excess already consumed by participating accounts. Previously committed work cannot be withdrawn. This does not guarantee simultaneous arrival or a particular response length. For ten full accounts and three visible claimants late in the cycle the upper bound is EUR 11.40 each if no other costs intervene.
- Each paid admission takes the transaction-wide lock, then the account lock and finally the Free lock when needed. The funding projection caches totals and outstanding protected shares. Charges update affected rows transactionally. Purchase changes, rate changes and time boundaries rebuild membership. Reconciliation and the independent report retain a slower reference path. Indexes support the common path. Measure latency and throughput separately before drawing performance conclusions.
- For automatic and enforced admission, supply a stable `attemptKey` per logical step. A repeated key with identical billing parameters raises `AttemptReplay` with the original reservation and completion flag. Never send on replay. A conflict rejects a changed price or scope. A separately admitted fallback has its own key. Cloud chat uses the existing turn ID, jobs the durable run, video the stream and question, and workspace/image operations the request ID. Missing client request IDs cannot identify otherwise independent submissions. Only hashes of the billing key and billing parameters persist. Model receipts match the observed attempt ID, including consecutive attempts with the same model.
- `reserveExposure` records only an additional uncovered amount and binds an opaque reference to the precise charge or invoice line. Pass the same line as the event key to `reconcile` and release the exact reference, service month and amount atomically. Older unassigned `pending_delta` amounts remain conservative until manually reconciled. A duplicate event is idempotent and a conflicting digest is rejected. External fees and infrastructure use their service date. Reconcile unresolved outcomes before retrying them. Computer accounting includes three minutes of idle cover, cumulative measurements and durable shutdown gaps.
- The additive migration creates funding slots for qualified purchases and tracks commitments in the current reporting month, still-current service windows and older unresolved commitments. Verify historical coverage, unassigned exposure, FX and totals with `ledgerDifference` before rollout. Do not mix worker versions. Keep migrations and deployment separate from code review. Switching every worker to `off` disables shared admission and retains the journal and activation. No mechanism guarantees final cost when upstream prices, FX, refunds or delayed provider charges change.

## Local verification

The standalone `auto-pool.test.mjs` and `pool-regression.test.mjs` use disposable PostgreSQL databases and synthetic data. The separate `pool-mutations.mjs` runner builds one in-memory source change at a time after a clean baseline. It fails on survivors, invalid mutation anchors or infrastructure errors. It reports the selected operators, not project-wide coverage. The funding scenarios include synthetic annual and month-end boundaries, concurrent replays, a cached 10,000-account reference comparison, charge corrections, refunds and multi-worker allocation. No CI triggers were added.


From the repository root, install the locked dependencies and point `ADMIN_DATABASE_URL` at a disposable PostgreSQL instance with permission to create test databases. Leave the pool settings unset. The suite supplies local provider responses and signs synthetic receipts using a temporary test CA.

```sh
npx --no-install tsc -p services/cloud/tsconfig.json
node --test services/cloud/cloud.test.mjs services/cloud/auto-pool.test.mjs services/cloud/pool-regression.test.mjs
node services/cloud/pool-mutations.mjs
```

Check that concurrent claims yield one HTTP 204 and one HTTP 409, that refunded purchases stop both bonuses, and that two different accounts cannot reserve the same remaining funds. These checks do not reconcile production receipts or invoices.
