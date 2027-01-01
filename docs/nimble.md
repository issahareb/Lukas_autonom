# Sponsored web research with Nimble

The server selects Nimble once for everyone with web access. Free, Pro, Max, guests, invitations,
temporary plans and people using a personal model key all use the same search route. Chat helpers
and scheduled jobs inherit it. Their existing tool permissions, exhausted-plan restrictions,
emergency stops and account limits still apply. The model used to answer the user can still cost money.

| Input | First choice | Grant unit |
| --- | --- | --- |
| Public question | [Search](https://docs.nimbleway.com/nimble-sdk/web-tools/search) with lite depth, location, language, recency and news focus when applicable | One request |
| Simple claim needing multiple sources (`purpose: "corroborate"`) | Search Lite, then one Medium agent if a completed listing has insufficient evidence | One request and at most one separately reserved run |
| Complex public question with `thorough: true` | [Agent](https://docs.nimbleway.com/nimble-sdk/web-search-agents/quickstart) with medium effort, a fresh identity and cited results | One run including status and result retrieval |
| Public web address | [Extract](https://docs.nimbleway.com/nimble-sdk/web-tools/extract/quickstart) with the basic HTTP driver and Markdown | One request |
| Public address in a reviewed path | [Extract Template](https://docs.nimbleway.com/api-reference/extract-templates-api/run-extract-template) with only the URL parameter | One request |

Only these four products are wired. There is no Social API, paid file parsing, bulk retrieval,
automatic driver upgrade or second paid provider. The service uses the REST API directly, so each
billable submission has a corresponding committed reservation. Do not install an additional Nimble
MCP connection with this key. It would have a separate path to the same balance.

## Choosing depth and freshness

The personal and hosted tools expose the same choices to Lukas when sponsored research is enabled.
No new user prompt or per-plan switch is needed.

- Use `thorough: true` for explicitly deep work, complex comparisons or disputed questions. This
  takes precedence over every purpose, skips the preliminary search and never reuses a saved listing.
- Use `purpose: "corroborate"` for a simple claim that needs cross-checking. The adapter looks for
  on-topic excerpts from at least two distinct registrable domains. Duplicate excerpts, weak
  coverage or signs of disagreement can trigger one independent investigation. This is a heuristic.
  The model must inspect original sources, resolve contradictions and disclose remaining gaps.
  An uncertain lookup never triggers another submission. If the agent cannot be admitted or fails,
  the model can still read the initial listings. Both steps share one account search slot.
- Use `purpose: "fresh"` on either web tool for live information, changes and explicit rechecks.
  Concurrent helpers in the same turn can still share a pending search. A fresh request bypasses
  completed references and invalidates the corresponding local entry.
- Use `purpose: "reference"` only for stable, impersonal public knowledge. Omitting the purpose
  keeps the original routing and skips cross-turn reuse. Only general searches without an age
  filter are eligible. The query and the user's request are screened for freshness. Searches
  match exact terms, kind, country and language. Page reads must pass destination validation
  again before lookup. A hit is formatted and attributed through the same evidence path.

Each adapter keeps up to 128 entries and 2 MiB of serialized provider data in process memory.
An entry expires after at most two minutes for listings or five minutes for a page. The existing
`LUKAS_LESE_CACHE_TTL_MS` can shorten both windows. Zero disables this reuse. References are
indexed with a process-local random HMAC key. No chat, account identifier, raw query key, agent
answer or template output is stored. The cache accepts only complete listings or plain extracts
from the specific HTTPS reference paths in `nimble-references.ts`, such as MDN and RFCs.
An out-of-scope hit, parameterized link or detected sensitive text excludes the entire listing.
Treat cached material as untrusted web content. Other processes and replicas fetch independently.
Every logical Cloud lookup still requires account admission, including cache hits. Only genuine
outbound submissions debit the grant. These optimizations do not change funding or enable billing.

## Before activation

1. Confirm the verified company workspace, exact expiry with time zone, remaining shared USD credit,
   remaining request and agent quotas, eligible products and worst-case cost per operation with Nimble.
   Include the status and result reads in the agent ceiling. Use the actual signed terms. The
   [public price list](https://docs.nimbleway.com/nimble-sdk/admin/pricing) can differ from a grant.
2. Require provider-side blocking of all overage, automatic recharge and conversion to paid usage.
   Obtain confirmation that the grant covers the product's end users. Leave the grant disabled if these
   conditions are uncertain. A local ledger cannot detect a vendor price change or outside usage.
3. Dedicate the workspace to this grant. All replicas using it must share one PostgreSQL database.
   Personal and Cloud can share that ledger only when they use the same database. Never give the
   operator key to a user, an app, a client-controlled MCP server or an independent installation.
   Review the provider and data destinations before activation. The app lists Nimble under web tools.
   The Cloud Store permission scope changes for existing users, including personal-key users.
4. Keep the web module enabled. The adapter only uses Nimble under standard/global model privacy
   with no custom model route policy. Existing private network exceptions cannot authorize sending
   internal addresses to Nimble. Only public terms and URLs belong in research tasks. The server
   screens common secret formats but cannot infer whether arbitrary prose is confidential.

## Provision once

Apply [the grant schema](../lib/lukas-core/nimble-grant.sql) as an operator in the service database.
It starts empty. Use a separate runtime role with the column permissions described in that file.
The following is a parameterized SQL template. Supply verified values through a trusted database client.
Use UTC for the expiry and integer millionths of a US dollar for all money fields.
Round remaining credit down and maximum costs up. Deduct pending or external usage before provisioning.
A zero price blocks that operation. Never replace the row on a restart, key rotation or month change.

```sql
INSERT INTO lukas_research.nimble_grant (
  expires_at, requests_left, agents_left, microusd_left,
  search_max_microusd, extract_max_microusd, template_max_microusd, agent_max_microusd
) VALUES ($1,$2,$3,$4,$5,$6,$7,$8);
```

The schema caps the initial grant at 1,250,000 combined requests, 12,500 runs and
2,500,000,000 micro-USD. Each admission must fit both the applicable unit balance and the
shared money balance. No future grant tranche is assumed.

Set `NIMBLE_API_KEY` in the server secret store. For reviewed, grant-covered URL-only templates set
`LUKAS_NIMBLE_TEMPLATES` to a JSON object such as
`{"https://shop.example/products/":"approved_product"}`. Replace the illustrative values with real
approved HTTPS path prefixes ending in a slash and their template IDs. The most specific prefix wins.
Omit the map for regular Extract only.

After confirmation, set `hard_stop_confirmed` and `active` to true on the provisioned row.
Select `LUKAS_NIMBLE=on` across the intended service replicas. A key alone does not change routing.
Leaving this mode off preserves the installation's earlier search configuration, including any
paid services it already uses.

## During operation

A single locked database update debits the upper bound before each outbound submission.
Missing balances, missing prices, an unconfirmed stop, database failures and the last 30 minutes
before expiry block new Nimble work. An unavailable direct agent or template can switch to basic Search or
Extract only before submission and with its own successful admission. Ambiguous submissions,
timeouts, cancellations and failures keep the reservation. There are no automatic refunds or repeated POSTs.
HTTP 402 pauses new admissions. A worker that received it stays stopped until restarted.
An in-flight task may complete after a pause.

Cloud counts one search slot under the account lock for a logical lookup, including its fallback.
Parallel helpers on the same turn share an identical pending lookup. A zero-cost entry preserves
plan counts without debiting the shared subscriber fund. The operator ledger contains only aggregate
counters and limits. It contains no prompts, account IDs, URLs or API keys.

To pause new debits while keeping paid fallback disabled, leave the mode on and run the first
statement. The second reports the remaining local allowance. Reconcile with the provider before
any restart after a refusal or restoration of a database backup.

```sql
UPDATE lukas_research.nimble_grant SET active=false WHERE singleton;
SELECT active, hard_stop_confirmed, expires_at, requests_left, agents_left,
       microusd_left / 1000000.0 AS remaining_usd
FROM lukas_research.nimble_grant;
```

The synthetic scenarios in [nimble-fixtures.mjs](../services/cloud/nimble-fixtures.mjs) use the
disposable Cloud test database and fake transports. They do not establish live provider pricing or billing behavior.
