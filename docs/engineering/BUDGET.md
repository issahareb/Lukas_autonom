# Expenditure control in the common model client

Status 16.12.2026. Only activated in an isolated test database. No authorization for paid calls.

## Behaviour

The existing day counter adds tokens after the call. When `LUKAS_SPEND_ACCOUNT` is set, `callLukasModel` also reserves its entire released maximum amount before each specific provider attempt. This also applies to an evasive route, a closing round or a separate reviewer, if they use the common client. The OpenAI SDK repetitions are set to zero when actively booking for this call.

The account is in the database of the instance, it knows an absolute total amount in millionths of a US dollar, a reserved amount, an expiration time and an explicit activation. Per provider and model, a route with maximum output in tokens and a binding maximum amount per request must be stored. A local model adapter can point to a paid intermediary and therefore also needs an approved route when the control is activated.

The conditional update and the new booking receipt are SQL statements, and a postgreSQL error, missing route, over-expenditure limit, expired account or insufficient balance prevents shipping. Without any environmental variable, the previous behavior is maintained; if cancelled after booking, the amount remains blocked; there is no automatic refund or budget renewal.

## Demonstration

```sh
python3 -B artifacts/api-server/bench/paw/check_budget.py
```

PAW_PG_BIN The test creates and migrates a separate cluster on a private Unix socket, and the model API is a local HTTP test service. 100 Test units and the route configured at ten units per request, and a deliberately failed HTTP call kept its reservation. 48 The database contained ten bookings and nine bookings made at the same time. 100 The test service did not reach another call, and it also checked deactivated and expired account, empty configuration, unknown route, excessive token request and rollback in the event of forced booking error.

## Limits before approval

- [spend.sql](../../lib/lukas-core/spend.sql) is a separate, unfilled scheme. No automatic change to existing instances. Account and routes come exclusively from trusted administration. Check for operation of separate database roles and write privileges restriction.
- The test occupies a limit for reservations and the actual invoice is only lower if the limit covers the entire most expensive permitted request including input, output, reasoning, cache, surcharges and provider repetitions. Before approval, check provider limits and tariffs and independently hedge maximum amounts. An estimate of average tokens is not enough.
- An account only includes processes with the same configuration and database, and the implementation does not separate customers within a shared account. Direct SDK calls outside of callLukasModel, external rating software, server rental and other services are not covered.

## Optional team reservations

The chat and server turn dispatchers can reserve all explicit `ask_subagent` calls in one model round before the first tool runs. Deploy `lib/lukas-core/spend.sql` and `lib/lukas-core/delegation-budget.sql` on a dedicated instance. Provide an active `LUKAS_SPEND_ACCOUNT` with verified maximum request charges for its permitted routes. Set `LUKAS_SUBAGENT_RESERVE_MICROUSD` to an integer allowance for each delegation, including its full sequence of attempts. An invalid configuration stops that batch. Leaving it unset keeps the existing serial execution.

Each helper has its own cap. The shared model client consumes the configured maximum before each call. Finishing the batch returns only the amount not used for attempts. After a crash an operator must reconcile holds and actual provider charges before releasing any funds.

Classification uses the entire allowed tool set. A shell, a database-defined agent, an unrecognised role or a write is a barrier. This is not a distributed queue. Keep separate machines or isolated containers for shell jobs from different requests. The limits do not cover direct third-party API usage, external infrastructure, dynamically created future plans or several tenants sharing one account. Run the new PostgreSQL CI checks on a private test server.

A repair chain (`fix_error` ) reserves three separate slots for diagnosis, implementation and review. The same rule applies through `mcp_call` and to standalone self-healing runs. In a mixed batch the reservation covers all direct helpers and all three stages of every repair before any helper starts. Custom Helpers cannot invoke delegation or discovery wrappers, including through a tool list stored before this restriction was introduced.

## Reviewed goals

See [GOAL-PLANNER.md](GOAL-PLANNER.md) for the opt-in task and project ceilings, prerequisite evidence and deployment limits.
