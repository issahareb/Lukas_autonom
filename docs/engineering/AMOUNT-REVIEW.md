# Amount review for structured EUR records

This optional, read-only module was added **after** the Grok study. It does
not change any study result or any existing chat. It does not send an offer,
reimburse an expense, create a payment or grant permission.

## Choosing the right API

- Use `calculateAmount(facts, rules)` in
  [amount-review.ts](../../lib/lukas-core/src/agent/amount-review.ts) for
  deterministic arithmetic only. It needs no model. Use `compareAmount` on
  a previously validated linked decision with the same snapshot and source IDs.
- The [server wrapper](../../artifacts/api-server/src/lib/checked-amount.ts)
  `runCheckedAmount` reads the approved case and its referenced policy once.
  It passes only the original source bodies and IDs to the read-only linked
  decision turn. It withholds the calculation and checks the response against
  the same snapshot. A determinate case may use the configured model and
  incur cost. A missing decision basis returns before the model call.
  `reviewAmountSnapshot` allows an explicitly supplied evaluator for tests.

The caller supplies the authorized scope, case ID and readers. Bind both
readers to the authenticated user and tenant and the same effective version.
Check the policy is current in the authoritative source. Keep structured
fields and display text consistent. A scope tag alone is not authorization.
Never use a model, chat or free-text email to choose the rules, resolve
receipt statuses or supply approval. Unsupported and malformed records throw
without echoing the data. Treat any error as a stop for manual review.

## Supported contracts

The single-item quote has a quantity, one SKU and an EUR price list with
the same SKU. Prices and delivery charges are nonnegative integer cents.
Discounts and tax rates are integer basis points. A minimum quantity can
make the product ineligible. A quantity threshold controls the merchandise
discount. The free-delivery threshold compares the exact discounted
merchandise amount before tax. A null threshold means shipping always
applies. Tax covers merchandise and shipping. The final gross is rounded
half up once. Intermediate calculations use big integers. Other tax bases,
currencies, compound taxes and line-by-line rounding require a different
contract.

Expense records contain unique line IDs and explicit evidence states. Denial
produces zero. Pending approval or any pending evidence keeps the case open.
A missing receipt requires an explicit policy of exclusion or manual review.
Only verified amounts count, subject to the overall ceiling. Private and
rejected items never contribute. Unknown or duplicate items stop processing.

The outcome separates an arithmetic match, a different amount, an
abstention and open evidence. Even a match always requires human review.
A calculated number may be shown as a comparison, never silently substituted
for the model response or counted as a corrected benchmark answer.

## Offline checks

From the repository root with installed dependencies, run

```sh
node --import tsx artifacts/api-server/scripts/check-amount-review.mjs
python3 -B artifacts/api-server/scripts/check-amount-precision.py
node --import tsx artifacts/api-server/bench/business/replay-amounts.mjs
```

The Python check compares 5,000 synthetic quotes and 5,000 synthetic expense
records against a separate Decimal and rule implementation. The last command
rechecks the original 20 amount fixtures. With the optional directory of
unpacked study evidence as its argument, the fixture adapter also inspects
all 120 corresponding recorded decisions. That adapter knows the controlled
German sentence templates. It is restricted to tests. It cannot safely
extract amounts or determine policy from real correspondence.
