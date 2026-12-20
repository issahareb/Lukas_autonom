# Spending controls

## What runs by default

A paid autonomous Personal run requires a funded operator account. The same rule covers recurring work, reviews, self-repair, automatic reflection, Moltbook, background indexing and their model helpers. The scheduler checks availability before claiming work. Each provider attempt still needs its own reservation. The dashboard reports whether background work has a budget, can run locally or needs attention. Availability does not promise that any particular model or remaining plan fits.

With no account configured, interactive requests (including manually requested reflection), public chat, incoming speech sessions and explicitly requested Enterprise jobs can still incur charges. Use `LUKAS_REQUIRE_MODEL_BUDGET=true` to require spending authority for these server-side model paths too. Setting `LUKAS_SPEND_ACCOUNT` also applies the account to interactive calls. An empty value is invalid. The daily token counter runs after a call. It remains a separate operational threshold.

For an isolated, free model, leave the account unset. Set `LUKAS_FREE_LOCAL_ROUTE=["example-model","http://127.0.0.1:11434/v1"]` and set `LUKAS_LOCAL_BASE_URL` to the same canonical endpoint. Select that exact local model. Leave `LUKAS_LOCAL_API_KEY` and `LUKAS_LOCAL_BILLABLE` unset. Only numeric loopback endpoints qualify. Do not expose a paid relay through this exception. A free route grants no permission to fall back to a hosted model, speech service or embedding API. Use `LUKAS_ROUTE_POLICY` and network controls to limit data flows separately.

## Provisioning a dedicated account

1. Make a backup, restrict database privileges and apply [spend.sql](../../lib/lukas-core/spend.sql) once to the installation's trusted PostgreSQL database. The application does not create accounts or set prices. Use the same account and database for all workers sharing a ceiling.
2. An administrator chooses a short expiry, absolute limit and provider/model allowlist. One dollar equals 1,000,000 micro-USD. For each permitted route, verify a binding upper bound for **one entire request** including the maximum input, output, reasoning, cache charges, media, surcharges and any provider-side retries. Leave a route disabled if that amount is unknown. Use separate provider limits for live sessions and other variable costs.
3. Review the bound against the provider and enforce it there too. Activate an account only after approval. Set `LUKAS_SPEND_ACCOUNT` to its exact ID and restart the intended workers. Restrict changes to rates, limits and activation to trusted administrators. Never expose these settings to the agent.
4. To suspend work, deactivate the account, keep its ID configured and stop dispatch. For a route or price change, drain jobs before reprovisioning. Keep all existing holds until reconciled. Record the provider request, attempt and account identifiers. The ledger does not issue automatic refunds, reset at midnight or reconcile invoices on its own.

The following dry run rolls back. The amounts are synthetic and the account remains inactive.

```sql
BEGIN;
INSERT INTO lukas_spend_accounts(id, limit_microusd, expires_at, active)
VALUES ('offline_example', 100, now() + interval '10 minutes', false);
INSERT INTO lukas_spend_routes(account_id, provider, model, max_output_tokens, maximum_microusd)
VALUES ('offline_example', 'local', 'example-model', 128, 10);
SELECT id, active, expires_at, limit_microusd - reserved_microusd AS remaining_microusd
FROM lukas_spend_accounts WHERE id = 'offline_example';
ROLLBACK;
```

## Reservation boundaries

A conditional debit and the matching attempt record commit in a single statement. Missing tables, malformed configuration, unknown routes, excessive units, inactive accounts, expiry and insufficient funds stop funded calls before dispatch. A failed request, cancellation or lost reply retains the hold. A supported fallback or a retry after explicit rejection of streaming needs a fresh reservation. The configured maximum is charged in full to the ledger for each attempt. It is never a measured invoice.

The legacy column `max_output_tokens` stores a route-specific per-attempt limit.

| Provider key | Exact model field | Unit |
| --- | --- | --- |
| `local`, `openai`, `anthropic`, `google` | Configured model, including each replacement and reviewer | Maximum output tokens |
| `openai` on public chat | Public or sales model | Maximum output tokens for that call |
| `openai-live` | Realtime model | One session creation or incoming call acceptance |
| `openai-transcription` | `gpt-4o-mini-transcribe` | Uploaded bytes |
| `elevenlabs-tts` | Speech model | UTF-16 code units |
| `elevenlabs-session` | Agent ID | One signed session request |
| `voyage` | `voyage-3.5-lite` | Number of inputs in a batch |
| `higgsfield` | REST model or MCP catalogue model | One generation submission, including the shared MCP path |

This limits **reservations**. A mispriced request, an unbounded live session or a different process can still cause a higher invoice. The browser-only demo with a visitor's own key, arbitrary external tools, hosting, carriers, purchases and external graders have separate costs. Use dedicated accounts per installation. Do not rely on the ledger to isolate multiple customers in a shared account. Provider catalog queries and hangups do not start a new generation.

## Offline verification

With a disposable loopback PostgreSQL administrator URL in `ADMIN_DATABASE_URL`, run the following from the repository root. Tests use synthetic rates, local fixtures and intercepted transports.

```sh
node artifacts/api-server/bench/regression/spend-envelopes.mjs
node artifacts/api-server/bench/regression/direct-spend.mjs
node artifacts/api-server/bench/regression/requests-sql.mjs
```

The older isolated cluster probe is available via `python3 -B artifacts/api-server/bench/paw/check_budget.py` with PostgreSQL tools in `PAW_PG_BIN`.

## Optional team reservations

The chat and server turn dispatchers can reserve all explicit `ask_subagent` calls in one model round before the first tool runs. Deploy `lib/lukas-core/spend.sql` and `lib/lukas-core/delegation-budget.sql` on a dedicated instance. Provide an active `LUKAS_SPEND_ACCOUNT` with verified maximum request charges for its permitted routes. Set `LUKAS_SUBAGENT_RESERVE_MICROUSD` to an integer allowance for each delegation, including its full sequence of attempts. An invalid configuration stops that batch. Leaving it unset keeps the existing serial execution.

Per-attempt limits also apply inside a helper hold. A larger call limit
cannot expand a child's allowance. Queued reviews for approved goals keep
the task and project limits. See [reviewed scheduling](GOAL-PLANNER.md).

Each helper has its own cap. The shared model client consumes the configured maximum before each call. Finishing the batch returns only the amount not used for attempts. After a crash an operator must reconcile holds and actual provider charges before releasing any funds.

Classification uses the entire allowed tool set. A shell, a database-defined agent, an unrecognised role or a write is a barrier. This is not a distributed queue. Keep separate machines or isolated containers for shell jobs from different requests. The limits do not cover direct third-party API usage, external infrastructure, dynamically created future plans or several tenants sharing one account. Run the new PostgreSQL CI checks on a private test server.

A repair chain (`fix_error` ) reserves three separate slots for diagnosis, implementation and review. The same rule applies through `mcp_call` and to standalone self-healing runs. In a mixed batch the reservation covers all direct helpers and all three stages of every repair before any helper starts. Custom Helpers cannot invoke delegation or discovery wrappers, including through a tool list stored before this restriction was introduced.

## Reviewed goals

See [GOAL-PLANNER.md](GOAL-PLANNER.md) for the opt-in task and project ceilings, prerequisite evidence and deployment limits.
