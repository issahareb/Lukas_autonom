# Private development with Railway Sandboxes

**Status** · Opt-in evaluation feature for Personal and Enterprise. It ships
disabled. Installing or building L.U.K.A.S., opening the page, or accepting
a result never provisions a sandbox. A live run needs a dedicated project, a
budget and an explicit request.

A user can commission a responsive web prototype, leave the app and return to
review the result. L.U.K.A.S. chooses implementation details and can repair
failed checks without requesting approval for each edit. The service uses
[Railway Sandboxes](https://docs.railway.com/sandboxes), part of
[Railway Express](https://docs.railway.com/platform/express-release).
The model receives no Railway tools or shell. This feature adds no general MCP
permission, cloud agent, release credential, automation or public preview.

## From brief to download

1. Open **Studio → Development** in Personal (`/development`), or
   **Development** in Enterprise (**Studio** on a phone). Only the operator
   can use Personal. Enterprise permits the active owner and explicitly
   allowed active user IDs. Trial accounts are excluded. Results are private
   to the submitting account, including when another user is an owner.
2. Enter a synthetic brief such as *Build a coffee shop with a cart. Add a
   Morning blend product and simulate checkout.* Optionally require specific
   initial text, or supply an accessible button name and the text expected to
   appear after clicking it. For example, use *Add coffee* and *1 bag in cart*.
   Enable **Test saving and reopening data with SQLite** for a data-backed
   prototype. Do not enter credentials, customer information or confidential
   code. The configured model provider receives the brief and criteria.
3. Check the displayed model, reservation and time limit, then choose
   **Build and test**. One start covers up to three model calls, including
   repairs. Closing the page does not cancel the job. **Stop project** requests
   cancellation on the server. An in-flight request may still be billed.
4. Review the initial and final screenshots at 390 × 844 and 1440 × 900,
   attempted fixes, tested interactions, measured usage when available,
   expiration and revision. The screenshots are inert. They show the user's
   button check when supplied, otherwise the generated workflow.
5. **Accept this version** enables a private ZIP download. **Request changes**
   starts a newly budgeted job with the prior source and feedback. It replaces
   the prior review, so a failed revision cannot be rolled back through this
   page. **Discard** removes the review data. No decision deploys, publishes,
   sends email, takes a payment or changes a repository.

The ZIP contains `index.html`, `style.css`, `app.js`, `README.txt`, four JPEG
captures and `checks.json` with source hashes, image ID, revision and steps.
In records mode it also includes `server.cjs`. Inspect the files before running
them in an isolated offline environment. The local starter uses Node 22.13+
with `node:sqlite`. Run `node server.cjs`, open the printed loopback address
and stop it with Ctrl+C. It creates a new `prototype.sqlite` beside the files.
No test database is exported. Keep the port private. The starter has no user
authentication and is unsuitable for production data.

## Operator setup

1. Use a separate Railway project and a dedicated, empty environment for **each
   installation**. Never clone the live environment. Keep the lab free of
   application services, shared secrets, volumes, public domains, webhooks and
   other sandbox users. Create an environment-scoped **project token** there.
   Store it only as a server secret. A CLI login, Railway API token, or an MCP
   server is unnecessary. Use a separate spending boundary if the production
   workspace must stay online when a hard usage limit is reached.
2. Run the normal database migrations. Provision the existing
   [spending ledger](../../lib/lukas-core/spend.sql) **once** in the installation's
   isolated PostgreSQL database if it has no spending tables yet. The file creates
   tables unconditionally. Skip it on an existing ledger. An operator must
   provision a finite, expiring active account and an exact model rate.
   Never reuse a test database or test rates in production.
3. Set the server variables below. Use Node 22.13+ and a continuously running
   worker. The default Personal role includes the worker. A Personal
   `LUKAS_ROLLE=web` replica requires a matching `worker` replica with the same
   database, policy, account and credentials. Enterprise runs the worker in the
   service. Grant the application access to create its own
   `lukas_development_jobs` table and indexes on first enabled startup.
4. Configure the normal L.U.K.A.S. provider credentials, allowed destination
   and route policy. The chosen Enterprise model must be in the active shared
   model list. Per-user provider overrides are excluded. Personal also requires
   `LUKAS_API_TOKEN`, even when running locally. Emergency stops, standard job
   quotas and route checks still apply.
5. Run `LUKAS_LAB_ENABLED=true npm run check:development` from an operator shell with the other settings supplied securely. This one command checks the project token, service instances and sandbox list. It sends read-only requests without starting the app, a model or a sandbox. Review the live pilot checklist below before enabling the flag on the server and restarting the relevant processes. Leave it off for zero additional
   spend. Enabling the worker allows it to claim previously queued work.

| Server setting | Required value |
|---|---|
| `LUKAS_LAB_ENABLED` | Exactly `true` to opt in. Defaults to off. |
| `LUKAS_LAB_PROJECT_ID` | UUID for the dedicated project, distinct from the host project. |
| `LUKAS_LAB_ENVIRONMENT_ID` | UUID for the dedicated environment, distinct from the host environment. |
| `LUKAS_LAB_PROJECT_TOKEN` | Environment-scoped project token. Never share it in the UI or with a model. |
| `LUKAS_LAB_MODEL` | One `provider:model`, with `openai`, `anthropic`, `google` or `local`. No automatic fallback. |
| `LUKAS_LAB_SPEND_ACCOUNT` | Existing spending account ID. Defaults to `LUKAS_SPEND_ACCOUNT`. When both are set, the IDs must match. |
| `LUKAS_LAB_DAILY_MICROUSD` | Positive integer daily admission limit across the installation, in millionths of a US dollar. |
| `LUKAS_LAB_ENTERPRISE_USERS` | Optional comma-separated user IDs. Leave unset for owner-only access. |

### Cost controls

The operator sets `lukas_spend_accounts.limit_microusd`, `expires_at` and
`active`, plus a matching `lukas_spend_routes` row with the exact provider
and model, `max_output_tokens` of at least 4096 and a conservative
`maximum_microusd` per attempt. Include the maximum input, previous source on
repair, output, reasoning, fees and a margin. The application cannot discover
the provider's contract. The spending ledger reserves a full attempt before
sending it. Failures do not refund a reservation. The account does not reset
automatically at midnight.

The separate job admission formula is `60,000 + 3 × maximum_microusd`.
For an illustrative rate of 10,000 micro-USD per model request, one admission
reserves 90,000 micro-USD ($0.09). These are example inputs, not a quoted
price. The full reservation counts on the submission date in UTC, including
cancellations. The ledger independently checks available funds on each model
attempt. Other jobs can consume a shared balance and stop a later repair.
Changing the rate cannot increase a previously accepted per-attempt limit.

**The $0.06 infrastructure allowance is an estimate.** Railway bills actual
resource usage, including traffic, independently. Application timeouts and
reservations do not impose an invoice cap. For mandatory limits, configure
independent [Railway usage controls](https://docs.railway.com/pricing/cost-control)
and provider spending limits before enabling the feature. Railway usage limits
can affect other services in the same workspace.

## Isolation and verification

- The [service](../../lib/lukas-core/src/development/service.ts) authenticates
  requests in the hosting application, scopes every lookup to edition and
  owner and validates a closed request format. A request UUID deduplicates
  identical submissions. A changed body under the same UUID is rejected.
  The server compares the displayed model and reservation with its current settings.
- PostgreSQL serializes admission for one active job across replicas. A
  [worker](../../lib/lukas-core/src/development/worker.ts) owns the job for up to
  20 minutes from submission. It checks access again during execution.
  Each commissioned revision starts a separate job.
- The [adapter](../../lib/lukas-core/src/development/railway.ts) verifies the
  project token, actual [environment](https://docs.railway.com/integrations/api/manage-environments#get-a-single-environment),
  absence of service instances and existing sandboxes before model work and
  again before creation. Any denied or ambiguous preflight stops the job.
  The operator remains responsible for ensuring the project is dedicated.
  No shared variables or credentials are fetched from the target.
- The model receives the brief, acceptance criteria, bounded previous output
  and a failure category when applicable. It gets no conversation memory,
  documents, plugins, production connections or publishing tools. Credential
  detection is a precaution and cannot guarantee a brief contains no secrets.
- The SDK requests one new standard sandbox with 1 vCPU, 2 GB RAM, no domain,
  `ISOLATED` networking and five-minute idle deletion. This network mode
  still allows outbound internet. Only the trusted build uses that connection
  to obtain a digest-pinned Node base image, Debian browser packages and a
  version- and integrity-pinned Playwright package. Debian packages are
  resolved at build time. The resulting image ID is bound to the review.
- The [runner](../../lib/lukas-core/src/development/runner.ts) takes the
  generated source as data on stdin. The model cannot select an image,
  command, filename, mount or execution option. Each attempt uses a new
  unprivileged, read-only container with no external network, no host mounts,
  no capabilities and bounded CPU, RAM, processes and scratch space.
- Chromium checks visible content, browser errors, overflow, the generated
  workflow and the optional human assertion in separate sessions. In SQLite
  mode a fixed loopback API creates a fresh schema per scenario. The test
  requires a write, a remaining record and a fresh browser session that reads
  the saved state and shows the expected text. The model cannot issue SQL.
  These smoke tests cannot establish full correctness, security or accessibility.
- A digest binds the result to the account, job, expiration, assignment,
  attempt, sources, runner image, checks and captures. Acceptance and download
  recompute the digest. The hosting dashboard never executes generated source.

## Cleanup and incident handling

The worker attempts deletion even if a stop, timeout or database failure
interrupts work. It checks the ID in the configured environment until it is
destroyed or absent. A review is released only after confirmed cleanup.
An idle timeout is a fallback. Neither closing the app nor disconnecting a
worker guarantees immediate deletion.

A lost lease is eligible for cleanup after 90 seconds. No successor replays an
interrupted model or provisioning request. An ambiguous create or delete
blocks the installation. A late creation response can still trigger removal.
Known IDs in the configured environment are retried after two minutes. An
unknown ID, a changed environment or sustained provider failures require an
operator. Inspect only the job metadata first.

```sql
SELECT id, state, environment_id, sandbox_id, creating, updated_at
FROM lukas_development_jobs
WHERE state IN ('queued', 'running', 'cleaning', 'blocked');
```

1. Stop new submissions. Keep the cleanup worker and its project token
   available while automatic cleanup is possible. Check the exact project,
   environment and sandbox ID in Railway. Do not copy tokens or raw logs
   into a support ticket.
2. For a known sandbox, resolve connectivity or token scope and allow the
   worker to retry. Never adopt or delete unrelated machines. For an unknown
   outcome, check creation history and ensure there is no request in flight.
   Confirm that the dedicated environment is empty with the provider.
3. Only when independently verified, stop the worker and reconcile **one**
   still-blocked row in a transaction. Recheck the ID, environment and last
   update under a row lock. Set `state='failed'`, `error='interrupted'`,
   `creating=false`, `sandbox_id=NULL`, `lease=NULL`, `assignment='{}'` and
   `evidence=NULL`. Retain the reservation and the incident record. Restart
   the worker and verify the slot is available. If uncertain, keep it blocked.

Private access expires 24 hours after submission. The running worker clears
expired payloads and normally removes compact records after seven days.
Unresolved cleanup records are kept for reconciliation. Stopping all workers
pauses physical deletion. Database backups and downloaded files have separate
retention. Before disabling the feature, finish cleanup and plan a final purge.

## Offline verification

Use an isolated environment with Node 22.13+ (Node 24 also works), npm 10+,
Chromium at `/usr/bin/chromium` and a disposable PostgreSQL database on IPv4
loopback. The database user must be allowed to create schemas. Use a URL
without query parameters. Never point tests at a real installation. Install
dependencies once, then run with no provider credentials.

```sh
npm ci --include=dev --no-audit --no-fund
node --import tsx --test scripts/development/railway.test.mjs
DATABASE_URL=postgresql://test:test@127.0.0.1:5432/disposable npm run test:development
```

The suite uses the real Railway SDK with a substituted transport, a loopback
model fixture, real PostgreSQL transactions, the trusted starter, and Chromium
at mobile and desktop sizes. The enabled UI path connects to an in-process
service with deterministic drafts. The first is intentionally too wide. The
second passes. Separate cases exercise real host authentication, cancellation
during creation, cleanup failures, stale decisions, price increases, expiry,
failed persistence and per-user access. Optional WebKit coverage uses
`LUKAS_LAB_TEST_WEBKIT=1` with a Playwright WebKit installation. This tests
touch input in the dashboard. The guest still uses Chromium. No Railway resources, paid model calls
or live application data are needed. Never run untrusted source on the host.

## Live pilot checklist

Local fixtures cannot verify a Railway account, a production guest build,
provider billing, generated code quality or physical resource deletion.
Before a rollout, authorize one separately budgeted pilot in a clean project.
Verify project-token permissions, outbound access for the trusted image build,
the guest's Docker limits and the absence of public routes. Submit a synthetic
brief with a known button outcome. Confirm both viewport captures, a fresh
SQLite read when enabled, the server-side removal check, and the absence of
the sandbox in Railway. Compare actual provider usage with reservations.
Test cancellation in a separately authorized run. Keep the feature off if
the account cannot provide these controls.
