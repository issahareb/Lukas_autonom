# Reviewed goals and spending limits

The default scheduler is unchanged. The optional reviewed planner selects one approved
goal per eligible autonomy cycle. It uses the existing trigger, supervisor, emergency
stop, policy and process lock. Installing the schema schedules nothing. Do not enable
it on an instance that cannot keep approval and budget administration separate from
the model, application tools and untrusted input.

## Prepare a dedicated installation

1. Deploy the application migrations and provision an operator-controlled account
   and allowed model tariffs as described in [BUDGET.md](BUDGET.md). Verify that the
   maximum charge for each attempt covers all billable tokens and surcharges.
2. As a trusted owner apply [approved-plans.sql](../../lib/lukas-core/approved-plans.sql)
   once after [spend.sql](../../lib/lukas-core/spend.sql). It creates no plans or credit.
   The optional helper reservation schema is separate.
3. Create a project in `lukas_plan_projects` with an account, ceiling and expiry.
   Create contracts in `lukas_plan_goals` for existing goals. Copy the reviewed title,
   description and acceptance criterion (`erledigt_wenn`) exactly. Set an estimate and
   ceiling in integer millionths of a US dollar, a benefit and urgency from 1 to 5,
   and any required prior goal IDs in the same project. Enable the reviewed rows.
   Keep the contract-to-goal and project-to-account bindings immutable during execution.
4. Restrict writes to these tables. The runtime needs SELECT on the plan data,
   EXECUTE on the charging function and column UPDATE only on the reservation counters
   and `last_attempt_at`. The function runs as the invoker. The runtime must have
   neither owner rights nor arbitrary access to mutate funding or approvals. Restrict
   schema creation and use a trusted search path. Confirm this with the deployed roles.
5. Set `LUKAS_GOAL_PLANNER=reviewed` and the matching `LUKAS_SPEND_ACCOUNT` on
   all participating workers before starting a supervised test. Keep background activity
   paused during setup. Unknown modes fail. A missing plan does not allow legacy work.
   To stop, pause the workers and deactivate the project. Changing the mode to `off`
   or unsetting it restores the original scheduler, which can run other goals.

## Selection and evidence

Eligible goals must still match the approved text and have room for the estimate
under all three limits. Each predecessor must be complete with its original approved
text and a concrete `nachweis` matching an operator's `accepted_evidence`.
A model reporting success cannot approve its own evidence. Missing dependencies
and unresolved cycles block selection. Review the evidence independently before
recording acceptance. Changes to accepted text invalidate its use as a prerequisite.

The score is twice the benefit plus three times the urgency, minus ten times the
estimate divided by the smallest remaining allowance. Ties prefer a goal that has
not been attempted recently, then the lower ID. This is a fixed scheduling rule.
Its weights have not been validated as an optimal long-term strategy.

## Boundaries

Selection is a snapshot. Recheck approvals before sensitive actions. A scoped
turn cannot create goals or update another goal via the built-in goal dispatcher.
The scope does not isolate a shell, a database owner, an external service or every
tool. Standard action approvals still apply.

Each synchronous inference through the shared client, including retries and scoped
helpers, records the contract and charges task, project and account atomically, or
fails before the request. Team preflight checks the whole proposed amount against
the narrower limits. Only the account hold is exclusive until individual debits.
Parallel work can therefore block later attempts without overspending. Already
attempted calls are never refunded automatically. Explicitly deactivating the
project or contract stops further charged attempts, not an already-sent request.

Costs from separate asynchronous reviews, background jobs outside this turn,
direct SDK calls, external tools and infrastructure need separate controls.
A spending cap is not a tenant isolation guarantee. The scheduler does not
approve external actions. It does not convert an interrupted action into success.

## Regression check

Run `node artifacts/api-server/scripts/check-goal-planner.mjs` with
`ADMIN_DATABASE_URL` pointing to an isolated test cluster that can create and drop
disposable databases. The test verifies eligibility beyond the latest eight goals,
dependencies and acceptance, pricing, atomic rollback, parallel attempts and
combined helper budgets. No provider credentials are needed.
