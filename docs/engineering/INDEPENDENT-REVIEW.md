# How to review Enterprise in an independent environment

[Deutsche Kurzfassung](#deutsche-kurzfassung) · [Threat model and checks](SECURITY-REVIEW.md) · [Report a concern privately](../../SECURITY.md)

**An independent security assessment and a long-term reliability report are still pending.**
This is a procedure for reproducing and challenging the maintainers' tests.
A passing job in this repository is internal evidence. The reviewer should
choose the revision, control the machine, keep the original logs and publish
their own scope and conclusion. Disclose any relationship to the project.

## Record the environment

Use a fresh checkout and an empty local PostgreSQL database on a disposable
machine. The tests create and drop schemas. The migration and recovery tests
also need a disposable cluster with permission to create test databases.
Keep production URLs, tokens, private files and model credentials off the
machine. Use loopback only. No command below needs a model.

Install dependencies and a matching PostgreSQL client first. CI uses Node 22
and PostgreSQL 16. The same test scripts also run with Node 24 and PostgreSQL
19. Use Bash on Linux and keep the evidence directory outside the checkout.
Run the commands below from the repository root in one shell.

```bash
set -euo pipefail
umask 077
proof=$(mktemp -d)
git rev-parse HEAD > "$proof/revision"
git status --porcelain > "$proof/changes"
sha256sum package-lock.json services/browser/package-lock.json > "$proof/locks"
node --version > "$proof/node"
npm --version > "$proof/npm"
npm ci --no-audit --no-fund
npm run typecheck:libs
node services/enterprise/build.mjs
node scripts/npm-inventory.mjs "$proof/inventory"
```

Record the PostgreSQL server and client versions, CPU and memory limits,
OS and image digest. Retain the package inventory. If your environment
allows a dependency advisory lookup, run the following separately. npm
contacts the registry with package metadata. Keep exit codes, time and the
full report, including outages. A missing result leaves the check open.

```bash
npm audit --json > "$proof/all.json"
npm audit --omit=dev --json > "$proof/runtime.json"
npm --prefix services/browser audit --json > "$proof/browser.json"
node artifacts/api-server/scripts/check-dependencies.mjs --strict
```

An advisory count covers known issues in the queried dependency graphs at
that time. Review application code, container images, runtime configuration,
the browser and system packages separately.

### Compatibility notes

Check `npm ls --all` separately. On the reviewed tree npm reports eight peer
dependency mismatches. The Pino bundling plugin 2.3.3 declares esbuild through
0.25.8 while this build uses 0.28.2. The PGlite socket package 0.3.4 lists
seven extension packages absent from this installation. The local database
path uses the socket library with the bundled trigram extension. The other
extensions and their command-line entry points have no test coverage here.

Keep these compatibility findings separate from the npm advisory totals. To
exercise the paths that Lukas uses, run the following in a clean environment
without model credentials. Port 5000 must be available on loopback.

```bash
node --import tsx artifacts/api-server/scripts/check-package-compatibility.mjs
node scripts/check-dependency-audit.mjs
npm run build -w @workspace/api-server
node scripts/check-pglite-protocol.mjs
node scripts/check-local-start.mjs
```

The tests cover multiline CSV and TSV, a MIME message built in memory,
multiple clients, credential storage and a local restart. They leave live
email delivery, all optional database extensions and future plugin versions
outside the checked scope.

## Check isolation and account limits

Deny external network access after provisioning the test dependencies.
Set `DATABASE_URL` to an empty test database and `ADMIN_DATABASE_URL` to
the admin database of the same disposable cluster. Use `127.0.0.1`, no URL
parameters and a private mechanism for credentials. Keep secrets out of
shell history and evidence. Review [the fixture](../../services/enterprise/isolated-fixture.mjs)
and [the assertions](../../services/enterprise/isolation.test.mjs) before running them.

```bash
: "${DATABASE_URL:?Set the disposable loopback test database}"
: "${ADMIN_DATABASE_URL:?Set its disposable admin database}"
node lib/db/check-migrations.mjs
npm run db:deploy
node services/enterprise/language.test.mjs
node services/enterprise/regression.mjs
node services/enterprise/account-capacity.test.mjs
node services/enterprise/isolation-evidence.test.mjs
node services/enterprise/identity.test.mjs
node services/enterprise/sso-server.test.mjs
node services/enterprise/actions.test.mjs
node services/enterprise/graph.test.mjs
```

For browser checks install Chromium during provisioning. Set
`BROWSER_EXECUTABLE_PATH` to its absolute path and `ENTERPRISE_BROWSER_TEST=1`
before the regression and SSO tests. The model endpoint is a local fixture.
Use a fresh test database for each separate run of the regression suite.

| Claim to examine | Evidence to collect | What a failure looks like |
|---|---|---|
| Staff only see assigned documents | Compare both staff views before and after each transfer | A former reader still sees a document or its previous revision |
| Identities are scoped | Try the synthetic staff and owner keys on the other fixture | A cross-instance state request succeeds |
| Changes respect role and revision | Record denied staff writes, stale edits and state after restart | Staff change another account or a stale write wins |
| Seat admission is atomic | Race two creations and two reactivations for one place | More than one succeeds or an inactive account retains access |
| Capacity and usage are separate | Inspect manager totals, pending invitations, expiry and per-user limits | Switching to unlimited seats increases the task budget |
| Recovery preserves data | Recreate data from the encrypted fixture and compare the record | Damaged data passes verification or a restored row differs |

Production uses **one installation and one database per organization**.
The isolation test uses two processes with synthetic users in two schemas
on a single local PostgreSQL service. It checks application behavior.
A reviewer should also examine database grants and operator separation on
two separately administered installations. Review access revocation during
an active job and audit-log visibility across roles. Use only data and
systems explicitly authorized for the review.

## Measure elapsed time

Choose and record the duration before starting. The default quick check
executes at least three cycles. A separate run can request up to 31 days.
The example below requests 24 hours. An interruption invalidates a continuous
run. Preserve the partial log, record the reason and start a fresh log for
a new observation window. Never concatenate attempts.

```bash
export ENTERPRISE_TEST_SECONDS=86400
log=$(mktemp "$proof/isolation.XXXXXXXX")
node services/enterprise/isolation.test.mjs > "$log"
node services/enterprise/isolation-evidence.mjs "$log" "$ENTERPRISE_TEST_SECONDS" | tee "$log.checked"
sha256sum "$log" "$log.checked" > "$log.sha256"
```

One process restarts early and then about every 15 minutes. Its peer stays
up. After each cycle the driver waits about five seconds. Every 20 cycles
it changes the document grant and checks a stale write. The last checks
deactivate an account and verify access again. The verifier checks the
observed duration, heartbeat gaps, request and rejection counts, restart
counts, the final status and the hashes of the recorded source, bundle and lock files.
Run it against the **original build**. Retain the build privately if a
different compiler or location produces a different bundle.

For a [three-track month of access and restart checks](../../artifacts/api-server/bench/regression/README.md#thirty-continuous-days),
use the dedicated controller and require 30 full days of shared observations.
The example above exercises document isolation alone. A synthetic counter
test, a short rehearsal and a production availability measurement answer
different questions. Report their results separately.

Failures, forced termination, missing heartbeats or a changed input require
investigation. Keep measurements of resource use, external reachability,
database restarts, forced crashes, duplicate side effects and recovery time
as separate evidence. A maximum local request time is neither an uptime
figure nor a production latency percentile. The test makes no statement
about model quality, peak concurrency, public exposure or real customer data.

## Recovery

The [backup utility](../../services/enterprise/backup.mjs) is run by the
operator. It supports `create`, `list`, `verify`, `drill` and
[offline recovery after database loss](OFFLINE-RECOVERY.md). Keep encrypted
copies off the host and keys in a separate secret store. A backup schedule
and a tested disaster recovery plan remain the operator's responsibility.

Point `ENTERPRISE_PG_BIN` at the directory containing `pg_dump` and
`pg_restore` for the server major version. The test below builds its own
fixture and disposable key. It checks encryption, a real restore, changes
to the ciphertext, swapped names, wrong keys and retention.

```bash
: "${ENTERPRISE_PG_BIN:?Set the matching PostgreSQL client directory}"
"$ENTERPRISE_PG_BIN/pg_dump" --version
"$ENTERPRISE_PG_BIN/pg_restore" --version
node services/enterprise/backup.test.mjs | tee "$proof/recovery.log"
```

## Reporting template

Record reviewer, affiliation, date, revision, lockfile digests, clean or
modified tree, OS, runtimes, network policy and test data. Include each
command and exit status, start and end times in UTC, elapsed seconds, restart
type, lost records, unexpected access, double execution, interruptions,
recovery time and evidence digests. Provide the reviewer's conclusions,
exclusions and unresolved risks. State which cases the reviewer added.
A checksum detects changes to a file. Independent custody and a signed report
are separate evidence for who produced it. Never publish raw credentials,
private task traces or sensitive security findings.

## Deutsche Kurzfassung

Unabhängige Sicherheits- und Langzeitberichte stehen aus. Die Anleitung
beschreibt einen Test mit zwei Prozessen und getrennten Datenbankschemata,
eine echte Wiederherstellung und die Kontrolle der Messdaten. Ein externer
Prüfer sollte die Version selbst beziehen, die Infrastruktur kontrollieren
und eigene Prüfungen ergänzen. Für den Dauerlauf vorher den Zeitraum
festlegen, Unterbrechungen dokumentieren und alle Versuche getrennt aufheben.
Die lokale Testdauer belegt keine Verfügbarkeit im Produktivbetrieb.
Betriebshinweise stehen im [deutschen Leitfaden](OFFLINE-REVIEW.de.md).

## Release review for approvals, external effects and recovery

Obtain the exact commit from the owner. Work from a disposable checkout, with
synthetic contacts and accounts. Run the existing independent review procedure
above. Keep credentials, raw messages and provider logs out of the report.
The implementation team cannot sign off its own independent review.

| Check | Evidence to collect | Acceptance condition |
| --- | --- | --- |
| Scope and consent | policy.ts, approval-sql, check-source-marks, check-consent | One concurrent redemption. No authority from content or a different scope. |
| Recovery of external effects | action-ledger.ts, live-actions, lost-response, crash-matrix without --smoke | Count effects at the receiver, including after process death. No duplicate or false success. |
| Delivery and orders | delivery-sql and intents-sql with --zones, sms-submission-crash, order-restart | UTC, Berlin and New York agree. Unknown stays held. A reviewed new action still works. |
| MCP and documents | connector-permissions, signed-order-mcp, Enterprise access-policy | Revocation and actor restrictions remain effective at execution. |
| Command boundary | host-command-policy and sandbox-transport on a disposable standard runner | Direct mode denied when disabled. No host mounts or inherited application credentials. Check allowed capabilities and egress separately. |
| Disaster recovery | Isolated recovery workflow and OFFLINE-RECOVERY.md | Source removed before restore. All records match. Recovery remains isolated. |

Run these extra tests after the build against a private local PostgreSQL test
server as described above. No service credentials are required. Run the last
command with an unprivileged account because it creates its own clusters and
PostgreSQL refuses to start as root.

```sh
p=artifacts/api-server/bench/regression
node "$p/delivery-sql.mjs" --zones
node "$p/intents-sql.mjs" --zones
node "$p/lost-response.mjs"
node "$p/crash-matrix.mjs"
bash "$p/fresh-recovery.sh"
```

Record the reviewer, independence statement, tested commit, platform, actual
configuration, commands, timestamps, observed effects, reproduction evidence,
severity, owner and retest result. Track skipped checks separately. Report
security findings via SECURITY.md. Archive the signed decision privately.
A loopback transport test cannot establish provider-side deduplication. Use
an explicitly authorized, isolated vendor tenant for live verification.
Never replay a real message, call or payment to resolve a test ambiguity.

Personal database connections use UTC for legacy zone-less timestamps.
Before upgrading a non-UTC installation, pause dispatch, record the old zone,
back up, drain workers, review outstanding actions and reconcile recent
deliveries against provider records. Changing a session default does not
rewrite historical timestamps. Do not mix writer versions or release pending
actions solely because a timestamp appears old.
