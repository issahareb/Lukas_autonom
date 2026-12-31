# L.U.K.A.S. Enterprise

[Deutsch](README.de.md) · [Local test procedure](../../docs/engineering/INDEPENDENT-REVIEW.md) · [Shared core](../../lib/lukas-core/README.en.md)

Enterprise runs in standard mode by default. New regular accounts, including
the owner and Microsoft Entra users, have no automatic expiry. Demo installations
set a 14-day term. Explicit trial keys last 48 hours from first use.

Run one installation with its own PostgreSQL
database per organization. It shares the model client and usage accounting with
the personal agent. Keep the two installations' databases, keys and private
knowledge separate. Start a demonstration with synthetic documents.

## Try Enterprise

- [Nordlicht Studio](https://lukas-enterprise-demo-production.up.railway.app/demo) is a guided, offline simulation. Start the Hotel Fjord
  example, compare the quote with the documents, submit a draft and approve or reject it.
  The staff, group messages and agent replies are fictional. Approval enables a draft download.
  Under **Knowledge → Download company data**, save the original fictional team
  and documents as Markdown. Import that file into the empty workspace or the
  Company Brain of an isolated installation to test the same case with a model.
  The file excludes your edits, chats and credentials.
- [Your own workspace](https://lukas-enterprise-demo-production.up.railway.app/demo/own) starts with empty knowledge. Paste public or
  redacted text or add TXT, Markdown and CSV files up to 24 KB each. Try local
  search, or supply a temporary restricted xAI or OpenAI key and a compatible
  chat model ID. Check the exact excerpts before confirming each paid request.
  The browser contacts the provider directly. Browser restrictions or unsupported
  model parameters can prevent replies. The provider's data policy applies.

Both demos are anonymous. Reloading clears tab state, including any key. Neither
connects to the Enterprise database, invites real employees or sends messages.
For persistent accounts, real agent execution, permissions and integrations,
sign in at the root of a **separate installation** with its own keys and test data.

## Docker Compose

Install Docker Desktop on macOS or Windows (Linux containers) or Docker Engine
with Compose v2.24.4 or newer on Linux. In the repository root, start the
[standard stack](../../compose.enterprise.yaml) and view the owner key privately.

```sh
docker compose -f compose.enterprise.yaml up --build --wait
docker compose -f compose.enterprise.yaml exec enterprise cat /keys/owner
```

Open [Enterprise](http://127.0.0.1:8081) and sign in. The first build downloads
dependencies. No provider is configured by default. Set model and provider options
in a private `.env.enterprise` in the repository root and repeat the start command.
Use `docker compose -f compose.enterprise.yaml down` to stop. Keep the database,
database-key and enterprise-keys volumes together. Back up the database and
securely retain the keys separately. Never share the output of the key command.

For an isolated [demo](../../compose.demo.yaml), run the following command and
open the [sample](http://127.0.0.1:8082/demo) or [empty lab](http://127.0.0.1:8082/demo/own).

```sh
docker compose -p lukas-enterprise-demo -f compose.enterprise.yaml -f compose.demo.yaml up --build --wait
```

Use the same project and both files with `exec enterprise cat /keys/owner`
to sign in at [the demo root](http://127.0.0.1:8082) or `down` to stop it.
The overlay ignores `.env.enterprise`. Never reuse a standard project or its
volumes for a demo. Both stacks publish only to loopback. Personal uses
[its own Compose file](../../docker-compose.yml). External services, HTTPS,
SSO and live models need separate configuration.

## Employee case panel

[Embed an optional panel](../../docs/engineering/EMPLOYEE-PANEL.md) in a
staff application with `ENTERPRISE_PANEL_ORIGINS`. The employee reviews
a small case record in Enterprise, chooses an authorized model, and decides
whether to show the answer beside the case. This feature is off by default.
It is unavailable in public demos.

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

Set `ENTERPRISE_RUNS_PER_USER_DAY`, `ENTERPRISE_RUNS_PER_DAY` and
`ENTERPRISE_PARALLEL_RUNS` consistently on every replica (positive integers,
restart required). Demo limits can only decrease. Each review consumes a run.
The parallel window counts running starts within three minutes across midnight,
so longer jobs can overlap. Set provider spending caps before raising capacity.
The default job limits remain 10 per person per day, 40 per installation per
day and three simultaneous jobs. Each group contribution counts. More seats
do not establish a safe concurrency level or a currency limit.

## Customer choices before startup

Use an isolated standard installation per organization. Managed hosting by Hareb Digital is available on request. Hosting and model billing are separate choices. For a new customer set both lists explicitly in the private root `.env.enterprise` before starting Docker Compose.

```dotenv
ENTERPRISE_ENABLED_PLUGINS=none
ENTERPRISE_KEY_PROVIDERS=none
```

- Enable only contracted connectors, e.g. `mail,teams`. Options are `mail` (IMAP or Graph), `project` (ClickUp or Graph), `meeting` (Fathom), `mcp` (external servers), `teams` and `slack`. Local document lookup retains its existing grants. Verify individual endpoints and accounts within each category.
- Allow personal keys via `ENTERPRISE_KEY_PROVIDERS=openai,anthropic` or include `google`. Connect in Plugins, obtain owner approval and select the model per agent. Model discovery does not confirm credit. A fresh personal-key-only instance requires no central keys or models for manual chat. Automatic routing and operator-only tasks need separate configuration.
- For local use, start Ollama and run `ollama pull qwen3:4b`. Set `ENTERPRISE_ALLOWED_MODELS=local:qwen3:4b` and, on the same host, `LUKAS_LOCAL_BASE_URL=http://127.0.0.1:11434/v1`. For Docker Desktop check host access via `host.docker.internal`. Keep ports private. An active route policy requires HTTPS off loopback. See [local models](../../docs/local-models.md).
- Omitted lists preserve legacy behavior. Recreate the service and test permissions after changes. Restrictions do not erase stored credentials. Drain work and remove and revoke obsolete credentials separately. Check operator accounts, SSO, other applications, public demos and telephony separately. Document recipients, approvals, retention and data flows before activation. Run `node --import tsx services/enterprise/access-policy.test.mjs` for offline checks.

### Personal Google connections in the marketplace

On standard installations, explicitly add `gmail` and/or `drive` to the approved plugin list. Preserve existing grants. The mail and knowledge permissions respectively control access. These previews are disabled in demo mode and when the list is omitted. Each organization keeps its dedicated database and plugin key. Each user has one connection per service. The previews never invoke a model or write Google data.

Register the exact HTTPS `ENTERPRISE_URL` origin followed by `/api/plugins/google/callback` on a Google OAuth web client. Keep `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` server-side. Only request `gmail.metadata` and `drive.metadata.readonly`. Protect callback query parameters from logging. Review Google's restricted-scope requirements before launch. See [setup and test procedure](README.de.md#gmail-und-drive-im-plugin-marktplatz). After the Enterprise build, run `node services/enterprise/google-market.test.mjs` for offline isolation checks.

### Changing the model list

After a restart the current deployment list controls the included base models.
A retired default cannot grant itself access from an old catalog. A saved
selection that is no longer available pauses the request. Select a replacement
or explicitly choose **Automatic**. Check group members before a rollout.

Additional hosted catalog entries require an enabled OpenAI route, a server
credential, a current catalog entry, owner approval and a successful recorded
owner test. A failed check for the current deployment takes precedence. An
owner test can incur provider charges. Restarting never initiates that test.

To run only local models, also set `ENTERPRISE_KEY_PROVIDERS=none`, remove
cloud entries from **both** model settings and remove unused provider secrets.
Drain old workers before the change. Verify the available choices after
restarting. Review connectors and other outbound services separately.
See [model changes and recovery](OPERATIONS.md#model-change-and-testing).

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

On a dedicated demo installation with key sign-in the owner can issue a 48-hour key from Team. An optional
`ENTERPRISE_TRIAL_SHA256` supplies the hash of a separately generated key at
startup. Only the first successful authenticated `GET /api/state` starts the
trial. Signing out, reactivating the account or restarting the server does
not extend it. Expiration blocks access and leaves stored data in place.
`ENTERPRISE_MODE=demo` enables the public browser demos and the 14-day term
for new key and Entra accounts. The hosted Railway service named
`lukas-enterprise-demo` or using its default public domain always uses demo mode.
Restarting preserves existing expiry dates. In key mode a bootstrap key change
resets the owner's term. In standard mode the owner can select **Team → Remove
expiry** for each still-active legacy account. This cannot revive expired or
disabled accounts or convert trial keys. Explicit trial API requests and
`ENTERPRISE_TRIAL_SHA256` still create time-limited trials in standard mode.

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
  Reconnect external MCP credentials that predate endpoint binding or refer
  to a changed server. See [connector permissions and migration](../../docs/engineering/CONNECTOR-CONTRACTS.md).

## Recovery and review

The operator runs [backup.mjs](backup.mjs) outside the web server. Configure
a private absolute directory in `ENTERPRISE_BACKUP_DIR` with mode 0700,
a distinct 32-byte hexadecimal `ENTERPRISE_BACKUP_KEY`, and matching
PostgreSQL client tools in `ENTERPRISE_PG_BIN`. Keep the key and off-host
backups in separate secure locations. `ENTERPRISE_BACKUP_KEEP` defaults to 14.
Test a restore into a disposable database before relying on a backup.
For total source database loss, see the [offline recovery procedure](../../docs/engineering/OFFLINE-RECOVERY.md).
It restores to a new, quarantined database for review.

Read the [review procedure](../../docs/engineering/INDEPENDENT-REVIEW.md)
for migration, identity, authorization, restart and restore tests. Internal
fixtures leave independent security review and long-term production
reliability open.
