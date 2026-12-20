# L.U.K.A.S. Enterprise

[Deutsch](README.de.md) · [Local test procedure](../../docs/engineering/INDEPENDENT-REVIEW.md) · [Shared core](../../lib/lukas-core/README.en.md)

Enterprise supports time-limited team pilots. Regular accounts, including the
owner, expire 14 days after creation. Optional trial keys allow 48 hours from
first use. These limits apply to Enterprise only.

Run one installation with its own PostgreSQL
database per organization. It shares the model client and usage accounting with
the personal agent. Keep the two installations' databases, keys and private
knowledge separate. Start a demonstration with synthetic documents.

## Private development

[Development](../../docs/engineering/RAILWAY-DEVELOPMENT.md) uses a dedicated
Railway project. It is off by default. An active owner or an explicitly
allowlisted user can commission a prototype with synthetic data, review its
browser evidence and download the accepted revision. Trial accounts cannot
use it. Enterprise model policy and per-user limits still apply. The worker
has no MCP, Company Brain, customer integrations or release actions.
On a narrow screen, open **Studio**.

## Upgrade notes

The previous limit of 11 accounts is now optional. To keep it, set
`ENTERPRISE_ACCOUNT_LIMIT=11` **before** rolling out the new version on every
replica. Valid settings are a positive decimal integer or `unlimited`.
Omitting the setting removes the fixed cap. Invalid settings prevent startup.

The owner always occupies one place. Every active unexpired account and
every unused active 48-hour invitation occupies one more. Users who manage
accounts can see the count. PostgreSQL serializes admission for limited
installations. An increase above the limit returns HTTP 409 with code
`account_limit`. The service also checks a startup invitation. Reducing the
limit leaves current accounts in place. Disable accounts to free capacity.

The default job limits remain 10 per person per day, 40 per installation per
day and three simultaneous jobs. Each group contribution counts. More seats
do not establish a safe concurrency level or a currency limit.

## Start a dedicated installation

Use Node 22 or later. Set configuration with a private environment or secret
manager. Keep credentials out of command history. Run from the repository root.

| Setting | Purpose |
|---|---|
| `DATABASE_URL`, `ENTERPRISE_ISOLATED_DB=true` | Separate PostgreSQL database for this installation only |
| `ENTERPRISE_BOOTSTRAP_TOKEN` | Random owner key of at least 32 characters when using key sign-in |
| `ENTERPRISE_ALLOWED_MODELS`, `ENTERPRISE_ADDITIONAL_MODELS` | Comma-separated provider and model IDs. The combined list keeps at most 12 distinct eligible entries |
| `ENTERPRISE_PLUGIN_KEY` | Private 32-byte key encoded as 64 hexadecimal characters for encrypted connection data. Keep it separate from the backup key |
| `ENTERPRISE_BIND_HOST`, `PORT` | Use `127.0.0.1` for local work. For a deployment, terminate HTTPS at a trusted proxy |
| `ENTERPRISE_PUBLIC_REFERENCES=true` | Optional public reference documents from this checkout |

```bash
npm ci --include=dev --no-audit --no-fund
node services/enterprise/build.mjs
npm run db:deploy
node services/enterprise/supervisor.mjs
```

[The service image](Dockerfile) starts with migrations and the supervisor.
Use `GET /health` for readiness. Deployment checks use isolated local replies.
Setting `ENTERPRISE_MODEL_CHECK` selects previously recorded model checks.
A real provider test is a separate manual, billable action. Do not put paid
checks in a build, startup command or pull request workflow.

## Sign-in and roles

Choose automatic language selection, German or English on the sign-in screen.
The preference belongs to this browser. Save drafts before changing languages
in a signed-in session. A reload can require a new key sign-in.

The **owner** manages all accounts, knowledge, model access and audit records.
An **admin** manages employee accounts within the admin's own agent grants.
An **employee** uses assigned agents and sees their own jobs. Review document
grants independently of job access.

For a short trial the owner can issue a 48-hour key from Team. An optional
`ENTERPRISE_TRIAL_SHA256` supplies the hash of a separately generated key at
startup. Only the first successful authenticated `GET /api/state` starts the
trial. Signing out, reactivating the account or restarting the server does
not extend it. Expiration blocks access and leaves stored data in place.
The 14-day term applies to both key and Entra accounts. Restarting with the
same credentials does not extend it. Rotating the bootstrap key in key mode
resets the owner's term. Plan for access expiry before starting a pilot.

For Microsoft Entra ID register a web redirect to
`https://<host>/oidc/callback`. Set `ENTERPRISE_ENTRA_TENANT`,
`ENTERPRISE_ENTRA_CLIENT`, `ENTERPRISE_ENTRA_SECRET`,
`ENTERPRISE_ENTRA_OWNER` and the HTTPS origin in `ENTERPRISE_URL`.
Assign each account its Entra object ID. Only the configured tenant can
sign in. Entra replaces key sign-in and disables key trials. The OIDC flow
uses PKCE, a nonce and single-use state. Disabling Entra clears its sessions
on startup. Plan the bootstrap key before switching back. SAML and automatic
group synchronization are outside this build.

## Connecting tools and data

- Import approved Markdown under company knowledge. Confirm that assigning
  and withdrawing access changes the relevant user's view. Keep the personal
  agent's memory and production data out of a trial.
- Give IMAP a dedicated mailbox via `ENTERPRISE_IMAP_HOST`,
  `ENTERPRISE_IMAP_USER` and `ENTERPRISE_IMAP_PASSWORD`. Limit Fathom access
  with `ENTERPRISE_FATHOM_MEETING_IDS` and `ENTERPRISE_FATHOM_KEY`.
- Configure ClickUp with `ENTERPRISE_CLICKUP_TOKEN` and a comma-separated
  `ENTERPRISE_CLICKUP_LIST_IDS`. The project agent can propose one new task
  per job. Review the destination, title and contents before approving. Only
  the proposer can approve. The owner can reject or reconcile an uncertain
  outcome. Check ClickUp before repeating an uncertain operation.
- For Slack, use the [manifest](slack-manifest.yaml), `SLACK_SIGNING_SECRET`,
  `SLACK_TEAM_ID` and optionally `SLACK_APP_ID`. Assign member IDs in Team.
  Teams uses `/api/teams/messages` and a single configured tenant.
- Internal MCP search requires both MCP and Company Brain access. Review any
  additional servers in `ENTERPRISE_MCP_SERVERS` separately. Group chat passes
  earlier contributions to later participants. Check membership and scope.

## Recovery and review

The operator runs [backup.mjs](backup.mjs) outside the web server. Configure
a private absolute directory in `ENTERPRISE_BACKUP_DIR` with mode 0700,
a distinct 32-byte hexadecimal `ENTERPRISE_BACKUP_KEY`, and matching
PostgreSQL client tools in `ENTERPRISE_PG_BIN`. Keep the key and off-host
backups in separate secure locations. `ENTERPRISE_BACKUP_KEEP` defaults to 14.
Test a restore into a disposable database before relying on a backup.

Read the [review procedure](../../docs/engineering/INDEPENDENT-REVIEW.md)
for migration, identity, authorization, restart and restore tests. Internal
fixtures leave independent security review and long-term production
reliability open.
