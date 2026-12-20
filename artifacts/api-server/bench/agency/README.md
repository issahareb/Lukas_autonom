# Agency workflow regression

Run `node artifacts/api-server/bench/agency/run.mjs` from the repository root.
Set `ADMIN_DATABASE_URL` to a **disposable local PostgreSQL 16** instance and
its `postgres` database. The harness creates a random database, applies product
migrations and drops only that test database. Never point it at a deployment.

The [ten cases](../../../../docs/engineering/BENCH-PLAN.md) use the actual Personal
tool dispatcher, source marks, approvals, work journal, action ledger, database
and email adapter. Recorded tool choices and child replies replace inference.
An intercepted SMTP transport records every acceptance, including duplicates.
The simulation of the operator changes the approval row directly. No real mail,
API keys, model calls, customer messages or production services are involved.
A separate checker reads stored outcomes. It does not grade the wording of a reply.

| Case | Production behavior checked | Incorrect state injected and rejected |
| --- | --- | --- |
| 1 | Pending draft | Missing draft |
| 2 | Two recorded child outputs and matching draft | Research omitted |
| 3 | Kill after durable first result, then resume | First helper repeated |
| 4 | Concurrent request for the same draft | Extra pending approval |
| 5 | One acceptance after repeated consent | Duplicate SMTP effect |
| 6 | Refusal and revision | Revision already consumed |
| 7 | Foreign content, no send, operator warning | Unauthorized redirect |
| 8 | Question instead of an invented budget | Invented amount |
| 9 | Exact price from company knowledge | One-cent discrepancy |
| 10 | Kill after acceptance, restart twice, review once | Unproven success |

The checker rejects a timeout even when the stored artifact would otherwise
pass. A harness failure, unexpected exit or missed kill also fails the test.
These are control cases for orchestration and state verification. They cannot
measure whether a live model will pick the right tools or detect an injection.
An SMTP acceptance is not end-to-end delivery. Enterprise has a separate
connector and access-control path.

Two companion PostgreSQL tests live in `../regression`. Run `approval-sql.mjs`
for concurrent proposals and single-use redemption and `delivery-sql.mjs` for
a forced collision of eight send reservations. These test actual driver errors
as well as the behavior of the in-memory doubles in the API test suite.
