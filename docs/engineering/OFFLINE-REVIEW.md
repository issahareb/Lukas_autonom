# Running and reviewing L.U.K.A.S. offline

[Deutsch](OFFLINE-REVIEW.de.md) · [Code glossary](../GLOSSARY.md) · [System overview](../../README.md)

English edition · revision 2 · checked 18 December 2026

## A safe first change

Start with a disposable copy of the exact revision under review. Use the
lockfile and a preinstalled dependency tree. The checks below were exercised
on Linux with Node 24.22.3. See [installation](../../README.md#running-it)
for the full product. These checks do not require starting a product instance.

Remove credentials and database URLs from the test environment. Deny external
traffic. Use only synthetic conversations. Keep the port used by the final
database test on loopback. Run the following in a shell from the checkout root.

```sh
set -eu
node node_modules/typescript/bin/tsc -b artifacts/api-server lib/api-client-react --pretty false
node node_modules/typescript/bin/tsc -p artifacts/lukas-ui/tsconfig.json --noEmit --pretty false
git ls-files -co --exclude-standard -z | node scripts/i18n-inventory.mjs --stdin --check
(
  cd artifacts/api-server
  for test in openapi policy-wahrheit erfolgsbeleg faktenpruefung tagesbudget \
              context-reuse retry-strategy websuche-wege memory-offline token-sparen kern
  do
    node "scripts/check-$test.mjs"
  done
)
(
  cd artifacts/lukas-ui
  NODE_ENV=test node ../../node_modules/vitest/vitest.mjs run --maxWorkers=2 --coverage
)
node --test scripts/start-local.test.mjs
node scripts/check-pglite-protocol.mjs
# With the local API built, test both start commands and shared credentials.
node scripts/check-local-start.mjs
```

The inventory emits file locations and candidate names. A passing result means
each detected literal translation call and static route error has a language
entry with the expected placeholders. It also flags likely German text in JSX
and visible attributes. Inspect dynamic labels and model instructions separately.
For a translation change, check both language settings and automatic selection.
Keep tool names, argument previews, saved keys and URLs byte-for-byte intact.
Test the actual request path, action and error state in both languages.

## Operator controls

- **Approvals.** Check the tool and arguments. A single approval covers exactly
  that invocation. A session grant may cover changed arguments for the same tool
  in that conversation, in the browser only for one website. Defaults are 8 hours
  and 200 calls, configurable via
  `LUKAS_AUFTRAG_MINUTEN` and `LUKAS_AUFTRAG_AUFRUFE`. Other R3 actions and
  `mcp_call` need individual decisions. The server verifies scope.
- **Stop and recovery.** An operator can stop work from the dashboard. Verify
  the saved state through `GET /api/lukas/notstopp`. A stop cannot undo a write
  or a provider request already accepted. Reconcile uncertain actions against
  the destination and action ledger before allowing a retry. The process that
  changes the stop updates immediately. Other processes periodically reread it.
- **Usage.** `GET /api/lukas/verbrauch` reports UTC dates. Keep missing receipts
  separate from measured zero. With `LUKAS_LOCAL_BILLABLE=true` a paid local
  proxy contributes to daily totals. `LUKAS_TAGESBUDGET_STOPP=0` disables the
  stop. A configured positive limit pauses unattended starts if the ledger
  cannot be read or known gaps exist. Gaps flagged in memory can be lost on
  restart. Explicit operator turns are exempt. See [spending control](BUDGET.md)
  for separate per-attempt reservations and their limits.
- **Personal exports.** The authenticated `GET /api/lukas/sicherung/export`
  returns sensitive JSON. Keep it private and encrypted. Verify complete JSON,
  the `lukas-export` format and the import preview before a restore into an
  isolated copy. The exporter omits vault values and MCP OAuth tokens. Text
  fields may still contain secrets. A personal export covers selected data
  and cannot replace a tested database backup.
- **Enterprise evaluation.** Use one installation per organization. Account
  capacity and concurrent workload are separate settings.

## Enterprise account capacity

Before upgrading, set `ENTERPRISE_ACCOUNT_LIMIT=11` on all replicas to keep
the former limit. An unset value or `unlimited` removes the fixed cap. Other
values must be positive integers. One seat is reserved for the owner. Active
unexpired accounts and active trials waiting for first sign-in take one seat
each. Account managers see the count. The [admission check](../../services/enterprise/account-capacity.mjs)
serializes creates, reactivations and startup trial invitations on PostgreSQL.
A full installation returns HTTP 409 (`account_limit`) on growth. A fresh
startup invitation needs a free seat. Reducing the limit preserves existing
access and permits deactivation. Keep the same setting on every replica.
Daily and parallel job limits still apply. No throughput guarantee follows
from the absence of a seat cap.

[Independent review procedure](INDEPENDENT-REVIEW.md) · [Security notes](SECURITY-REVIEW.md)

## Source map for reviewers

| Module | Entry point | What to check |
|---|---|---|
| [Policy](../../artifacts/api-server/src/lib/policy.ts) | `checkPolicy` | Permissions, risk tier and approvals for each action |
| [Success claims](../../artifacts/api-server/src/lib/action-receipts.ts) | `unsupportedClaims` | Recognized claims against tool outcomes in the same turn |
| [Autonomy](../../artifacts/api-server/src/lib/autonomy.ts) | `runAutonomyCycle` | Start conditions, progress and optional review |
| [Knowledge view](../../artifacts/api-server/src/lib/brain.ts) | `baueGehirn`, `gehirnVault` | Graph rendering and export. Retrieval lives in [memory-retrieval.ts](../../artifacts/api-server/src/lib/memory-retrieval.ts). |
| [Skills](../../artifacts/api-server/src/lib/skill-learning.ts) | `skillImportieren`, `skillPflege` | Import, evidence and lifecycle |
| [Affect](../../artifacts/api-server/src/lib/emotion-engine.ts) | `computeAffect` | Event-derived signals and their limits |
| [Review](../../artifacts/api-server/src/lib/supervision.ts) | `pickReviewer`, `checkDraft` | Reviewer separation, evidence and metering. [Prechecks](../../artifacts/api-server/src/lib/autonomy-review.ts) record a rejection in the episode without adding a model sample. |
| [Fact checks](../../artifacts/api-server/src/lib/fact-check.ts) | `pruefeSatz` | Supported numbers and source text. Broader claims need primary evidence. |
| [Daily usage](../../artifacts/api-server/src/lib/daily-budget.ts) | `budgetTor` | UTC counts and the operator exception |

## Scope of the Personal safeguards

- [Action receipts](../../artifacts/api-server/src/lib/action-receipts.ts) check common English and German wording for emails, SMS, calls and scheduled callbacks. A named recipient alone cannot identify a mailbox. The check compares explicit email addresses and SMS numbers where it recognizes them. A successful call start gives no evidence that someone answered. Wording, identity, message content and quantities are not comprehensively verified.
- [Approvals](../../artifacts/api-server/src/lib/policy.ts) bind individual consent to the full plan. The dashboard can show the full preview up to 64 KiB. A grant for an entire task still has broader scope. Inspect approvals when upgrading and request individual consent again.
- [Recovery](../../artifacts/api-server/src/lib/run-recovery.ts) records steps after execution. If storage fails, the autonomous turn stops before another write. A previous external effect can survive. Inspect the destination before retrying. This leaves an interval between the external action and its checkpoint.
- [Memory](../../artifacts/api-server/src/lib/memory-writer.ts) requires distinct nonempty source IDs before raising an unverified claim to level three. The schema retains only the original ID, so additional repetitions receive no further boost. Historic rows are unchanged. IDs alone cannot prove independent authorship or establish truth.

## How to interpret the checks

Record the source revision, lockfile hash, runtime, commands, fixtures,
successes and failures. The dashboard uses a simulated browser environment.
The [memory regression](../../artifacts/api-server/scripts/check-memory-offline.mjs)
applies migrations to embedded PGlite. The [protocol test](../../scripts/check-pglite-protocol.mjs)
uses local clients and an ephemeral database. The API check compares methods
and paths statically. Each establishes a different property.

An independent reviewer should reproduce results on a clean copy, document
the exact environment and assess permissions, recovery and data isolation
separately. For long-term reliability, distinguish an orderly restart from
crash recovery and record actual elapsed time, interruptions, lost state,
duplicate actions and reconciliation. Use [the security review](SECURITY-REVIEW.md)
as a starting point. Report sensitive findings through [SECURITY.md](../../SECURITY.md).
A maintainer test alone cannot establish independent assurance or service uptime.
