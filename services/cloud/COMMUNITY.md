# Shared workflows and monthly allocation

This change builds on #261. The service installs the additive schema under its startup migration lock. Deploy the server before enabling the associated client features. Review the existing privacy notice, ownership configuration, cost ledger and moderation operations before rollout.

## Skills and safety

A proposed revision uses the skill actually associated with the completed response. Semantic selection remains available for other lessons. The teacher decides novelty and success. Enabling automatic improvement is separate consent per original private skill. Automatic updates require the same recorded revision, the same evidence, current ownership, an active account and no sharing token. Auto review is initiated by the interactive client's existing suggestion flow. Scheduled jobs do not train a background worker. Neither link sharing nor importing authorizes updates or actions. Restoring any of the last 20 private snapshots creates a new revision, pauses automation and revokes existing links. Copies remain independent. Per-version positive counts start again. Older use dates inform optional local reminders.

Under /api/cloud/learned, GET /catalog?q= searches at most 100 results per response. Public submissions and older unapproved listings await operator review. Links remain unlisted. Reports hide a template for the reporter, blocks exclude that creator from authenticated previews, search and copying. A person with a valid unlisted URL can still open the anonymous page. A block does not retract a URL. GET /owner/queue returns the next 100 submissions and reports. The verified owner can approve, withdraw a token or suspend all sharing by the creator. A suspension affects sharing only. Resolve appeals by an authorized operator removing the matching suspension in a reviewed administrative transaction. Removed tokens never reactivate. GET /owner/outcomes uses the same verified email check as owner invitations. No client-supplied role is trusted.

## Recommendations and measurement

A revocable 30-day code is redeemable once by a newer account within its first seven days before buying. The creator must predate the recipient. Successful redemption consumes the code atomically. Rejected claims leave it usable. Issue a new code for the next recipient. Codes are limited to 20 accepted referrals per creator in 30 days. Both accounts receive a temporary 5% Instant allowance boost per active referral, capped at three simultaneous boosts. The Free day and week windows scale by that fraction. Paid plans protect the additional Instant amount from strong-model spend. Benefits last at most 30 days from the original in-window purchase, ending on expiry or revocation. No cash, no transfer and no grant of a plan. The signed production receipt must include a positive price and a valid original purchase date. Trials and partial historical data need separate reconciliation. No rewards for reviews. Existing tester invitations and pricing are unchanged.

The dashboard covers still-existing accounts registered during the most recent 90 days since measurement began. It counts only interactive requests on day zero and the exact 24-hour windows at days 1, 7 and 30. Only matured cohorts are included in each denominator. Conversion is a first qualifying, nonrevoked production purchase within 30 days of account creation. A deleted account or deleted conversation can lower retrospective figures. This does not measure causal uplift, prompt impressions or lifetime value.

## Budget rollout

- LUKAS_POOL_MODE defaults to off. Set shadow with a conservative LUKAS_POOL_USD_PER_EUR between 0.1 and 10 inclusive on every process to observe the UTC-month paid ledger and unsettled reservations. The rate is USD per EUR. Never guess a default conversion rate. Invalid active settings prevent startup. Shadow does not change hold decisions.
- Only after reconciliation, enforce enables the common gate. The target is EUR 8 per distinct currently active, verified paying account, less a 10% buffer. Grants, trial codes, sandbox and free accounts do not increase the denominator. All paid charges, including Free, searches, learning, background tasks and metered computer charges, consume room. Own infrastructure is excluded when marked unpaid. With zero qualifying buyers there is zero paid room. Do not enable on an empty or incompletely backfilled ledger.
- Each paid hold takes the account lock, a portfolio transaction lock and, when needed, the existing Free lock. Requests reserve their maximum, with proportional token limits where allowed. A declining fraction protects other subscribers. Surplus can expand the premium share by up to half a per-account base. Plan windows still limit individual work. Local routes remain available through their existing routing policy.
- Pending reservations count. In enforce mode a crash keeps the full hold until actual reconciliation. Metered settlement must report real spend even above a hold. External invoicing, provider retries, late computer shutdown charges, exchange-rate movements, month boundaries, refunds and disappearing subscribers can still move actual average costs above target. Reconcile invoices and capacity before turning this on. This is a gate on new reservations, not a financial guarantee.
- Return to off on every worker to disable pooling without deleting billing or history. Keep pending migrations and any production rollout separate from code review.

### Launch with a mixed TestFlight and production population

1. Keep the existing per-account gates while staging. Set the same approved USD-per-EUR rate and `LUKAS_POOL_MODE=shadow` on all workers. Confirm invoices, coverage of metered charges, pending holds and first paid dates before enabling allocation. No active mode accepts an absent or invalid rate.
2. After reconciliation, configure `LUKAS_POOL_MODE=auto` with that rate on all workers together. Do not mix worker policies. Before the first active Production buyer the mode observes only and individual budgets remain binding. This is a pre-launch allowance, with no cross-account bonus and no claim that test expenses can be covered by zero buyers. Test expenses in the same UTC month still consume budget when allocation starts.
3. The first paid reservation attempt with a qualifying subscription latches enforcement in PostgreSQL under the existing cross-worker lock. Once latched, losing all buyers blocks paid reservations even after restart or month rollover. The budget itself resets each UTC month. The existing explicit `enforce` mode always blocks with zero buyers. To suspend allocation intentionally, use `shadow` or `off` across all workers. Do not delete the activation record. Reconcile outstanding holds before reverting.
4. The owner panel shows mode, qualifying count, buffer, available funds and overrun. The usage table works independently of exchange rate configuration. It groups metered USD amounts by activity and quota, once per ledger entry. Estimates are identified by the ledger flag. Unsettled reservations have priority over estimates. The totals are accounting signals, not invoices. Token counters are shown as recorded. They cannot establish actual savings or success rates. Reads never trigger pool activation or model calls.

## Local verification

The standalone `auto-pool.test.mjs` uses a disposable PostgreSQL database and synthetic purchases. Run it alongside the existing Cloud suite when verification is authorized.


From the repository root, install the locked dependencies and point `ADMIN_DATABASE_URL` at a disposable PostgreSQL instance with permission to create test databases. Leave the pool settings unset. The suite supplies local provider responses and signs synthetic receipts using a temporary test CA.

```sh
npx --no-install tsc -p services/cloud/tsconfig.json
node --test services/cloud/cloud.test.mjs
```

Check that concurrent claims yield one HTTP 204 and one HTTP 409, that refunded purchases stop both bonuses, and that two different accounts cannot reserve the same remaining funds. These checks do not reconcile production receipts or invoices.
