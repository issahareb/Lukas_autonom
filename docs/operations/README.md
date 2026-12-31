# Operating L.U.K.A.S.

English · [Deutsch](README.de.md) · [Project home](../../README.md) · [Documentation](../README.md)

[Installation](#installation) · [Provider settings](#before-connecting-a-provider) · [Features](#capabilities) · [Updates](#updates-and-recovery) · [Source setup](#development)

## Installation

- **Windows** · If needed, run `wsl --install` in an administrator PowerShell window. Restart when prompted. In Docker Desktop go to *Settings → Resources → WSL Integration* and enable your distribution. Run the remaining commands in Ubuntu from your Linux home directory. [WSL 2 instructions](https://docs.docker.com/desktop/features/wsl/)
- **macOS** · Select [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/) for Apple Silicon or Intel. Wait until Docker is running. In Terminal use `bash install.sh` explicitly even if your default shell is Zsh.
- **Linux** · Use Bash with `curl` and [Docker Engine](https://docs.docker.com/engine/install/) with Compose. If Docker is missing, the installer can run Docker’s installation script.

Check `docker info` and `docker compose version` in the chosen shell.
After startup open `http://127.0.0.1:8080` in a browser on the same machine.
Keep the host and Docker running for continuous operation.

The [quick start](../../README.md#running-it) uses the [installer](../../install.sh).
It requires Docker Compose 2.24 or newer. The default installation folder is `$HOME/lukas`
or `/opt/lukas` for root. The installer uses your locale. To force a language,
set `LUKAS_INSTALL_LANG=en` or `LUKAS_INSTALL_LANG=de` when running it.

The default address is `127.0.0.1:8080` on the machine running L.U.K.A.S.
For a remote host use an SSH tunnel or HTTPS. For automatic TLS, point your
domain at the server, allow ports 80 and 443, replace the example hostname and
run the reviewed script with the domain option.

```bash
LUKAS_DOMAIN=app.example.org \
  bash install.sh
```

**Terminal download** · In an empty directory you can also save the installer
as follows. Review it before running `bash install.sh`.

```bash
host=raw.githubusercontent.com
repo=issahareb/Lukas_autonom
base=https://$host/$repo/main
curl -fsSLo install.sh \
  "$base/install.sh"
```

### Docker Compose

For manual installation, review [Compose](../../docker-compose.yml), choose a
private `POSTGRES_PASSWORD` and start with `docker compose up -d` in the checkout.
Keep the port on loopback. Compose provides `DATABASE_URL` and the named
`lukas-daten` volume mounted at `/daten`. A manual `docker run` needs the same
persistent mount, for example `-v lukas-daten:/daten` with the actual volume name.

If `LUKAS_API_TOKEN` and `LUKAS_TRESOR_SCHLUESSEL` are absent, the image can
generate them when `LUKAS_DATEN_DIR` points at persistent storage. Retrieve
the login token privately from `/daten/geheimnisse.json`. The file also holds
the vault key. Keep it out of logs, chat and shared terminals. On ephemeral
hosts supply both secrets through the platform. Losing the vault key can make
stored provider credentials unusable.

## Before connecting a provider

Use synthetic data and a restricted provider account for the first check.
Read the [configuration example](../../.env.example) alongside the settings below.
For installer-managed setups put custom settings in `lukas.env`. Explicit Compose
environment entries take precedence over this file. Check the effective settings
without printing secret values.

**Data flow.** Connected providers can process conversation text, retrieved
documents, tool output and screenshots. Check the actual destination, permitted
data classes, retention terms and any required contract. `LUKAS_ROUTE_POLICY`
can restrict routes for the [shared client](../../lib/lukas-core/src/model/route-policy.ts).
With no policy, routes are unrestricted by this control. A `local` endpoint may
proxy a paid remote service. Check browser, telephony and other integrations separately.

**Browser.** Screenshots are enabled by default. Password fields are cleared for
capture, but other information can remain visible. Set `LUKAS_BROWSER_BILDER=aus`
or use `LUKAS_BROWSER_BILDER_SPERRE` with a comma-separated list of domains.
Review page text separately. The [browser service](../../services/browser/engine.mjs)
can operate on visible text or selectors. Hidden controls can be unreliable.

**Incoming calls.** The example and new installer-managed `lukas.env` files
set `LUKAS_TELEFON_STRENG=true` to keep inbound calls on the public prompt.
Without it a matched private contact can access private context. The personal
number in the enquiries inbox is a filter. Review [owner access](../phone-owner-access.md)
before granting tools. The installer preserves existing operator settings.

**Host access.** Leave SSH credentials out unless a dedicated execution host
is required. To use the Docker workspace while blocking direct SSH commands,
set `LUKAS_EXECUTION_BACKEND=docker` and `LUKAS_DIRECT_SSH_COMMANDS=false`.
Direct SSH commands require an explicit `LUKAS_DIRECT_SSH_COMMANDS=true`.
Keep `LUKAS_HOST_EXECUTOR_ENABLED=false` to disable the local `nsenter` path.
Direct SSH and host commands always require R3 approval. A legacy
`LUKAS_HOST_APPROVAL=false` cannot lower it. Isolated commands retain their existing policy.
Model requests for calls and callback scheduling need R2 approval for the exact request.
Number restrictions still apply.

**Upgrade check.** Review the SSH account before enabling a remote workspace.
The default `VPS_SSH_USER` is now `lukas-sandbox`. Provision this restricted
login or specify your dedicated account explicitly. Existing explicit values
remain in effect. Docker socket access can confer root privileges. Keep the
execution machine separate and check mounts, network and connector access.

**Untrusted input.** The policy checks the emergency stop and tool permissions.
Reads and internal actions are generally R0 or R1. External or critical operations
typically require permission at R2 or R3. Check the tool and arguments before
approval. After a recognized external read, certain R1 actions require additional
approval. Identified chats and jobs retain the marker across restarts without a timer.
The [restart test](../../artifacts/api-server/scripts/check-source-marks.mjs)
also checks the shared anonymous marker. Its default window is 30 minutes.
Zero restores this default. Retrieved summaries and recognized external memories
trigger protection again. Copied information may lose its original label.
Review [model privacy profiles](../SECURITY-MODEL.md)
before sending real data.

### Spending

- The [daily counter](../../artifacts/api-server/src/lib/daily-budget.ts) records usage
  after calls. `LUKAS_TAGESBUDGET_WARNUNG` defaults to 1,500,000 tokens per UTC day.
  `LUKAS_TAGESBUDGET_STOPP` defaults to 2,000,000 (explicit 0 disables it). This can stop
  later autonomous starts. Direct operator requests are exempt from this stop.
  Set `LUKAS_LOCAL_BILLABLE=true` for a paid local proxy.
- Paid autonomous model work requires a [monthly amount](../engineering/BUDGET.md#monthly-budget)
  approved in the settings. For fixed ceilings per route, set `LUKAS_SPEND_ACCOUNT`
  and provision a [dedicated account](../engineering/BUDGET.md#provisioning-a-dedicated-account).
  Requests with unknown cost keep their reservation. An operator can name a single free
  loopback route in `LUKAS_FREE_LOCAL_ROUTE`. To require authorization for
  interactive model requests too, set `LUKAS_REQUIRE_MODEL_BUDGET=true`.
- Set separate provider and infrastructure limits. Direct API clients, telephony
  and hosting can incur charges outside the shared client. Test refusal in a
  disposable setup before unattended work.

## Capabilities

### Personal

- **Goals.** The [autonomy loop](../../artifacts/api-server/src/lib/autonomy.ts)
  checks for work every 270 minutes by default. When nothing changed it can skip
  the model. [Schedules](../../artifacts/api-server/src/lib/schedule.ts) and
  [goal criteria](../engineering/GOAL-PLANNER.md) support recurring work and
  explicit acceptance. Owners can rate replies and correct outcomes.
- **Memory.** [Hybrid retrieval](../../artifacts/api-server/src/lib/memory-retrieval.ts)
  combines text, vector and keyword signals. Earlier versions of facts remain
  history. A [knowledge graph](../../artifacts/api-server/src/lib/brain.ts),
  summaries and [reviewed skills](../engineering/SKILL-EVIDENCE.md) inform later
  actions. Feedback changes the context supplied to the model.
- **Tools.** [Specialist agents](../../artifacts/api-server/src/lib/subagents.ts),
  [external MCP tools](../../artifacts/api-server/src/lib/mcp.ts), web search,
  GitHub reads and a [conversation sandbox](../../artifacts/api-server/src/lib/code-sandbox.ts)
  can assist a task. The default container backend needs an SSH host. The owner
  reviews proposed code changes.
- **Communication.** Dashboard chat, WhatsApp, email, ClickSend SMS, [website chat](../engineering/VISITOR-WIDGET.md)
  and voice calls need different integrations. Inbound SMS are recorded for
  review. The [voice setup](../TELNYX.md) uses a separate provider. Check the
  configured account and destination before granting permission.
- **Dashboard.** Setup, knowledge import, website metrics, approvals, notifications,
  usage, credentials and exports live in the [React UI](../../artifacts/lukas-ui/src/App.tsx).
  Review alerts separately from system monitoring.

### Enterprise

[Enterprise](../../services/enterprise/README.en.md) has its own process and
PostgreSQL database. Use a separate installation and secrets per customer.
Management grants access. Administrators can assign employees only the agents
they hold. Use access keys or Microsoft Entra ID. There is no fixed account
ceiling by default. `ENTERPRISE_ACCOUNT_LIMIT` can restrict account creation.

IMAP, ClickUp, Fathom and Markdown/Obsidian supply data. A person approves
creation of a ClickUp task. Slack and Teams provide chat channels.
The shared model client does not grant access to all Personal tools.

### Background work

- `LUKAS_AUTONOMY_ENABLED` · `LUKAS_AUTONOMY_INTERVAL_MIN` — Allow autonomous work and set the polling interval.
- `LUKAS_BACKGROUND_PAUSED` — Pause self-started work. Explicit schedules, chat and calls can continue.
- `LUKAS_SUPERVISION` · `LUKAS_REVIEW_MODELS` — Select a second model for review. Its calls can incur charges.
- `LUKAS_GOAL_EVENTS_ONLY` — Permit only the supervised goal-event exception during a pause. The emergency stop still applies.
- `LUKAS_STABILE_WERKZEUGE_MAX` · `LUKAS_LESE_CACHE_TTL_MS` — Set the size of the stable tool set and the read-cache lifetime.
- Set `LUKAS_ALARM_EMAIL` to an approved address to forward urgent notifications. This requires outgoing mail credentials and a background worker. Leave it unset for dashboard notifications only. The worker checks every two minutes and claims up to ten open items from the last 24 hours. Workers sharing a database wait at least 30 minutes between claims. A claim survives restarts and leaves the inbox open. A crash or uncertain SMTP response can lose the email copy. The worker does not resend a claimed notification.
- Review who can read that mailbox. Forwarded email can include private notification subjects and excerpts. `LUKAS_DAILY_REPORT_LANGUAGE=en` selects English alert headings. It does not translate saved text. [SMS delivery alerts](../engineering/SMS-DELIVERY.md) contain a local record number and a short instruction.
- Personal generates a daily inbox report from stored records. It uses no model. **Mark as read** closes the notification without queuing a reply or granting approval. Model totals describe the previous Berlin calendar day. A quiet report means the numeric filter logged no exceptions. It cannot certify every statement.
- Set `LUKAS_DAILY_REPORT_LANGUAGE=en` for English headings and ISO dates. German (`de`) is the default. Original evidence and previous reports keep their language.
- Set `LUKAS_TAGESBERICHT_STUNDE` to an integer from 0 to 23 in Berlin time. The default is 7. An invalid value pauses reports. `LUKAS_TAGESBERICHT=off` or `aus` disables them. The service checks after startup and every 15 minutes. It handles the previous calendar date when due, including 23- and 25-hour days. It does not backfill earlier missing dates.
- The report and inbox notification are saved together. Set `LUKAS_TAGESBERICHT_EMAIL` only for an authorized recipient. This optional copy can include contact details, tool results, approval previews and transcript excerpts. The winning writer attempts email after committing. A crash or uncertain provider response can leave the inbox report without a delivered email. There is no automatic resend.
- `LUKAS_LOG_RETENTION_DAYS` — Remove technical logs of model calls and tool steps after this many days, once a day. The default is 400 and the smallest value is 90. Any other value, such as `off`, keeps everything. Chats, memories, ratings, goals, reports and daily cost totals are never removed.
- `LUKAS_OWNER_NAME` · `LUKAS_EINRICHTUNG_IMPORT` — Provide initial profile and company settings.
- `LUKAS_WEBSITES` · `LUKAS_WEBSITES_EXTERN` · [`LUKAS_PROJECTS`](../project-context.md) · `LUKAS_PROJEKTE` — Configure website analytics and project recognition.
- `LUKAS_WIDGET_HOSTS` · `LUKAS_WIDGET_SUGGESTIONS` · `LUKAS_VERTRIEBS_CHAT_ORIGINS` · `LUKAS_PUBLIC_SOURCES` · `LUKAS_ANFRAGEN_EMAIL` — Control the widget, optional follow-up calls, sales origins and enquiry destination.

## Updates and recovery

Use a maintenance window. Pause new jobs, drain writers and check external
actions. Protect separate off-host copies of the database, `/daten`, `.env` and
`lukas.env`. The archives contain private data and are unencrypted. Leave enough
space for a second database and a safety copy. Use the same user, directory,
Docker context and Compose project throughout.

1. Review the current installer, then run `bash install.sh` again. It selects the
   latest stable release. If none is available, including after withdrawal of
   the only release, it stops before changing the installation. Older copies
   may still select `main`. Download the current script before an update.
   Automatic selection refuses older or diverged releases and stops if the
   comparison fails. An explicit `LUKAS_REF` (tag, branch or commit) bypasses
   this check. Use `LUKAS_REF=main` only for intentional development installs.
   Rollback uses the local backup without a release lookup. The installer resolves
   the version to a commit, checks the downloaded image revision, pins its digest
   and verifies the signature if `cosign` is installed. It keeps existing network
   settings. `LUKAS_BUILD=1` builds locally and uses a local tag.
2. On an image change the database must be running. The installer saves SQL,
   data files, the previous Compose file and a checksum manifest in `./sicherungen`.
   It retains the latest 5 complete sets and protects the active restore pair.
   `LUKAS_SKIP_BACKUP=1` (also `LUKAS_OHNE_SICHERUNG=1`) explicitly gives up
   automatic rollback for that change. A repeated installation of the same
   image keeps its restore pair. A startup failure can leave the new release
   selected. Inspect `docker compose logs lukas` before proceeding.
3. For an installer-managed Personal deployment only, review newer writes and
   ensure the previous image is still available locally. Run
   `LUKAS_ROLLBACK=1 bash install.sh` (also `LUKAS_ZURUECK=1 bash install.sh`)
   only when ready to return to the paired database snapshot. Earlier archives
   without a verified pairing require manual review.
4. The installer takes a safety copy, loads a separate PostgreSQL database,
   checks pending work and compares protected records including actions,
   credentials, spending and the emergency stop. It rechecks after stopping
   Lukas and exchanges the database names in one transaction. Other clients
   can block the switch. Newer writes stay in a database named `lukas_archive_…`
   with connections disabled. They are absent from the active snapshot.
   The data volume and secrets stay in place. Reconcile files, external
   effects and anything outside the checked tables separately.
5. On failure, inspect the database names, active configuration and logs before
   restarting. A late failure can leave Lukas stopped. After an interruption,
   check the private `.lukas-install.lock` directory and confirm no installer
   is active before moving it aside. Retain the archive until independent
   recovery has been verified. See the [rollback review](../engineering/ROLLBACK.md)
   and the separate [Enterprise procedure](../engineering/INDEPENDENT-REVIEW.md#recovery).

Personal stores the full preview for new individual approvals. Requests
over 64 KiB are denied. After updating, request individual approvals again.
Review long drafts carefully as the approval record contains their entire
text. Existing task grants retain their scope. A failed checkpoint stops
the autonomous turn. Completed effects remain in place.

Use the persistent emergency stop in the dashboard or `/api/lukas/notstopp`.
After a restart, inspect [checkpoints](../../artifacts/api-server/src/lib/run-recovery.ts)
and the [action ledger](../../artifacts/api-server/src/lib/action-ledger.ts).
Resolve uncertain external effects against the destination before retrying.
A fresh agent turn can continue from saved state. Do not assume exact replay
or guaranteed delivery.

For several instances, use PostgreSQL, route chat streams to the same worker
for their lifetime, and separate `LUKAS_ROLLE=web` and `LUKAS_ROLLE=worker`.
The [instance bus](../../artifacts/api-server/src/lib/instance-bus.ts) propagates
stop events. The [Railway configuration](../../railway.json) uses versioned
migrations before startup. Rehearse restores on a disposable installation
before working with real customer data.

## Development

Use a fresh checkout with Node.js 22.21 or newer and npm 10 or newer. From
the root, install locked dependencies and create a local configuration in a
directory without an existing `.env`. Review all values before enabling a model.

```bash
npm ci --no-audit --no-fund
cp .env.example .env
```

**PostgreSQL.** Configure `DATABASE_URL` for a disposable database before migrations.
Run the last command in a second terminal.

```bash
npm run db:deploy
npm run dev:api
npm run dev:ui
```

### Local trial

For a private, single-process trial open Terminal on macOS, Bash on Linux
or the Ubuntu terminal in WSL 2 on Windows. Use a fresh checkout on a
private machine. Leave `DATABASE_URL` unset. After installing dependencies,
run `npm run build && npm run start:local`. Open `http://127.0.0.1:5000`
in the browser on that machine. Set `PORT` to use a different local port.

The English command stops before migration if `DATABASE_URL` is set. The
older `npm run start:lokal` still accepts an external PostgreSQL connection
and can migrate that database. Check your environment before using it.

PGlite stores files under `.lukas-daten/postgres`. Set `LUKAS_PGLITE_DIR`
to choose a different location. The existing `LUKAS_DATENORDNER` also works.
Use one setting. Changing it selects another directory without moving data.
Keep the same directory across restarts. Stop all processes before copying
data. If a lock remains, verify who owns the directory before proceeding.
Never remove a lock on a running instance. The embedded socket is for a
trusted single-user system. Keep it private.

Keep `.lukas-daten/postgres.zugang/geheimnisse.json` or the configured
`LUKAS_DATEN_DIR` safe. Back up the database and secrets together while stopped.
PGlite connections share a session. Use PostgreSQL for concurrent installations.

[Offline checks](../engineering/OFFLINE-REVIEW.md) · [Contributing](../../CONTRIBUTING.md) · [Security reports](../../SECURITY.md) · [Code glossary](../GLOSSARY.md)

## Browser in Personal Compose

Compose starts Playwright with its own Chromium process, private profiles,
health check and network. No browser port is published. Only the API joins
both this network and the database network. The browser has web access.
The installer builds the browser from the same Git commit as the API.
A checkout can build both services with `docker compose up --build -d`.
Allow extra time and disk space for Chromium on first start.

A dedicated volume stores a random RPC token. Only the browser entrypoint
writes it, and the API mounts it read-only. An explicit `LUKAS_BROWSER_URL`
in lukas.env keeps your external endpoint and its own token. The included
service still starts. Never share the profiles volume between installations.
It can hold signed-in sessions and is outside the installer's data backup.
After recovery, invalidate old sessions and sign in again. Stop the stack
before rotating the shared token volume and keep database volumes intact.

### Research before an action

With the browser service configured, a public read can use
`browser_do` with `{"publicRead":true,"schritte":[{"art":"oeffne","url":"https://example.org/"}]}`.
Optionally append one `{"art":"scrolle","anzahl":2}` step (1–20).
This follows the existing `browse_page` policy, including checks for email
links. It uses a fresh profile and returns text. Do not supply login links
or secret URLs. Public pages still run scripts and make network requests.
The service rejects a mixed read and action. Submit a separate exact plan
with a named session for interactive work. Inspect every step before
approving. A click, keystroke or form entry can already have an effect.
