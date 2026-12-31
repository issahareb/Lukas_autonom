# Security model

[German design notes](SECURITY-MODEL.de.md) · [Operating guide](operations/README.md) · [Report a vulnerability](../SECURITY.md)

This page describes the Personal server. Enterprise has a [separate review procedure](engineering/INDEPENDENT-REVIEW.md). Neither document certifies a deployment.

A language model proposes actions. [The policy module](../artifacts/api-server/src/lib/policy.ts) checks the tool, target, arguments, execution environment and available authorization before [the executor](../artifacts/api-server/src/lib/lukas-tools.ts) uses credentials. A model response saying the operator authorized an action carries no authority on its own.

## Trust boundaries

```mermaid
flowchart LR
    Operator --> Auth[Authenticated channel]
    Auth --> Context
    Public[Visitors and callers] --> PublicContext[Restricted context]
    Sources[Web, email and MCP] --> Context
    Context --> Model
    PublicContext --> Model
    Model -->|Proposed tool request| Policy
    Policy -->|Permitted| Executor
    Policy -->|Needs approval| Dashboard
    Dashboard -->|Scoped grant| Policy
    Executor --> Database
    Executor --> Services
```

| Channel | How to interpret identity |
|---|---|
| Dashboard | Protect `LUKAS_API_TOKEN` as a privileged credential. Use HTTPS and keep the API behind a trusted access boundary. |
| WhatsApp | Verify the provider's signature before matching sender numbers against `WHATSAPP_OWNER_NUMBERS`. A name in a message cannot establish ownership. |
| Public chat | Keep private context and privileged tools out of the visitor session. Origin checks and rate limits do not identify an operator. |
| Phone | Caller ID may be spoofed. A personal number used to filter enquiries does not authorize private access. See [phone access](phone-owner-access.md). |
| Incoming SMS | Treat a claimed sender number as untrusted. Do not authorize work from an unsigned message. |
| Outgoing SMS | A [delivery alert](engineering/SMS-DELIVERY.md) requires a verified provider lookup for a known accepted message. Acknowledging an alert cannot release an action hold. |
| Scheduled work | Reuse only grants valid for the specific scope. Without a current user reply the agent cannot infer fresh consent. |

## Which actions can run

The table gives examples. Check `riskFor`, `checkPolicy` and the service-specific checks for the effective rule at execution time.

| Tier | Typical action | Control |
|---|---|---|
| R0 | Read memory, search the web or retrieve a public page | Usually automatic. Reads can introduce untrusted content or disclose data to providers. |
| R1 | Save a memory, update a goal, make a motion video from a public website or run an isolated command | Usually automatic within the configured environment. Some tools require additional checks. |
| R2 | Send email or SMS, call a contact | Requires applicable authorization. |
| R3 | Interact with a browser using `browser_do` or run a host command on any host backend | Requires approval. Service restrictions still apply. A browser plan that only opens a normal page, scrolls or waits is reading and counts as R0. |

- Calls and callbacks requested by the model require R2 for the exact action and separate destination checks. Caller ID is not proof of identity.
- Proposing a code change and applying it are separate operations.
- An MCP server may have effects beyond its description. Review its credentials and configured tier. An unknown target cannot inherit a known low-risk server's permissions. You can let single reading tools of an R2 server run without a question. See [connector permissions](engineering/CONNECTOR-CONTRACTS.md#personal).
- Keep `LUKAS_EXECUTION_BACKEND=docker`, `LUKAS_DIRECT_SSH_COMMANDS=false`, `LUKAS_HOST_EXECUTOR_ENABLED=false` and `LUKAS_HOST_APPROVAL=true` unless the deployment has a documented reason to change them. Enabling host execution can expose files, credentials and databases outside the sandbox. R3 is mandatory even if a legacy installation sets the flag to false. Direct SSH commands require explicit opt-in. Check [existing installations](operations/README.md#before-connecting-a-provider) explicitly.

## Approval for a session

"Always allow in this session" on an approval card covers one kind of action in one conversation. Defaults are 200 calls and 8 hours, `LUKAS_AUFTRAG_AUFRUFE` and `LUKAS_AUFTRAG_MINUTEN` change them.

- **Browser.** The grant names the website it was given for. Before every step the browser service looks at the real element on the page. It refuses, and Lukas asks one by one, when the step leaves the website, buys, books, orders, sends, publishes, deletes, signs in, uploads a file, or touches password, code, card or wallet fields. Without a browser service that can check this (`/healthz` reports `schutz: 1`), the button is not offered.
- **Never by session.** Host commands, payments, wallet changes, email, SMS, calls and an unknown connector target.
- **Age question.** If the user has told his age in the conversation and asks for it, Lukas may answer a plain "Are you over 18?" himself. A date of birth, an identity check and a captcha stay with the user.
- **iPhone app.** Face ID is asked for money, contracts, access data, deleting and server commands. Other approvals take a tap. The server decides which is which (`heikel`).

## Approval records and external content

In the dashboard chat, a short clear yes ("yes, send it", "ja, schick ab") can approve an R2 email, media or MCP action. This works in English and German with the same rules: the message must be nothing but the approval, exactly one request may be open in that chat, and any negation, condition, question or quotation voids it. With several open requests, name the number ("approve approval #12") or use the card. R3 always needs the card.

One-off approvals expire after 30 minutes. The argument hash binds a request to its parameters and scope. Inspect the destination, content and scope before granting access. The server refuses requests whose approval preview exceeds 64 KiB. It renders a simple email as recipient, subject and full body. Additional arguments cause a fallback to JSON. Revise and resubmit a request if the operator cannot review it completely.

Web pages, third-party tools and incoming messages may contain instructions designed to induce an action. For recognized sources, the policy tracks recent exposure in memory. It also stores a timestamp in PostgreSQL for chats with a positive identifier and jobs with a stable progress key. Other reads set a shared PostgreSQL timestamp for unidentified contexts. After a restart this can prompt for extra approval even in another unidentified context. Only the protective marker uses this fallback. It never grants access or combines approval scopes. Chat and job markers have no time expiry. Only the shared fallback and short-lived process cache use the time window. Zero or an invalid value restores the 30-minute default.

Selected R1 operations such as new subagents and code proposals can rise to R2. Isolated commands have a specific exception. Personal memory search checks marked source chats again and treats unlinked conversation copies and episode summaries conservatively. Copies, exports and transformations outside these paths can still lose their provenance.

Retrieving a recognized external memory or claim in a Personal chat or background turn refreshes the marker before the model sees the results. Reviews should cover copying, summaries and older records without labels. See the [reproduction guide](engineering/ASSURANCE.md).

### Policy changes and outbound data

Personal rejects unclassified tools before issuing a card. Every external MCP call needs a matching live registration, operation and grant. R2 remains a conservative discovery hint. A hint cannot authorize an unknown operation.

Migration 0044 expires outstanding unversioned approvals. Complete urgent reviews first, stop all old workers and deploy the same build and settings to all replicas. [Approval revisions](../artifacts/api-server/src/lib/approval-revision.ts) include the built-in policy version, execution mode, direct SSH and host settings, workspace mode, task grant limits, source window and optional operator revision. Bump the built-in version for policy changes. For an administrative change, set a **new, never reused** `LUKAS_POLICY_REVISION` in the server environment and restart all workers together. The revision is read at startup. A grant cannot cross revisions, including on chat, voice, callback, purchase and task paths. Previously completed actions and uncertain purchase outcomes keep their original identifiers.

[Outbound inspection](../lib/lukas-core/src/agent/outbound-data.mjs) checks structured arguments before approval and on reuse. Personal covers email, SMS, calls and callbacks, public knowledge writes, web requests, browser plans, commands, GitHub searches and file reads, code proposals, mail searches and MCP tools. Enterprise checks remote MCP queries, IMAP searches and ClickUp task text. Recognized credentials and payment card patterns block transmission. The classifier returns categories only. Inputs exceeding 32 levels, 16,384 visited nodes or 1,048,576 UTF-16 code units fail closed. Personal requires exact review for recognized bank accounts. After external content or for an MCP destination it requires R3. Ordinary local reads retain their existing permissions.

Pattern matching can miss sensitive content or flag ordinary data. File contents, indirect references, model-provider traffic, arbitrary encodings and data generated inside a command are outside this check. Keep destination restrictions and network isolation in place.

### Verify Personal approval and action history

Migration 0045 installs transactional triggers on `lukas_approvals` and `lukas_aktionen`. New row changes append a SHA-256 chain containing operation, table, row ID, time and row digests. The extra history omits plaintext drafts, recipients and results. Restrict its access and include it in full database backups. Application exports do not include the audit table. No earlier history is reconstructed.

Run the [read-only verifier](../lib/db/verify-security-events.mjs) from the source checkout with `DATABASE_URL` configured. After the first recorded change, store the checkpoint separately in trusted, versioned storage with independent write permissions. Verify against that retained file before keeping the next checkpoint.

```sh
node lib/db/verify-security-events.mjs > first.json
node lib/db/verify-security-events.mjs first.json > next.json
```

Only accept successful commands. A failed check calls for investigation before replacing the retained file. A local chain alone cannot detect deletion of its tail or a full rewrite by a database administrator. A trusted checkpoint covers the prefix up to that position. No automatic external upload, signing or third-party attestation is configured.

### Retaining a checkpoint on an independent host

Use a separate operator account and a read-only `DATABASE_URL`. Prepare an empty private directory outside the database host and application account. Use a protected, versioned volume supporting hard links. Check the first nonempty history independently before initialization. Substitute the absolute directory below.

```sh
# Once, after establishing trust
node lib/db/retain-checkpoint.mjs /srv/lukas-review --init
# Subsequent scheduled runs on the independent host
node lib/db/retain-checkpoint.mjs /srv/lukas-review
```

The job verifies the history against the latest retained checkpoint before creating a new file. Unchanged history creates no file. Alert on nonzero exit or missed runs. Preserve the records and investigate missing or invalid checkpoints. Never automate `--init`. Enforce retention separately. Anyone who can replace both stores can change the evidence. Events since the last checkpoint remain outside its coverage. The [isolated recovery drill](engineering/OFFLINE-RECOVERY.md) uses synthetic data.

## Model privacy profiles

`LUKAS_MODEL_PRIVACY` applies to model clients that call `checkRoute`. Invalid profiles deny the route.

- `standard` preserves configured providers. A configured `LUKAS_ROUTE_POLICY` still applies. External providers can receive conversation text, documents and browser content.
- `restricted` requires a matching category in `LUKAS_ROUTE_POLICY`. Wildcard fallback is disabled. Pin the exact provider and model for each permitted category and the exact URL for local-compatible endpoints.
- `loopback` permits only the local provider with an HTTP(S) URL on 127.0.0.1 or [::1]. This means the same network namespace as the app. A separate container or remote compatible endpoint will be refused. A configured route policy further narrows access. External embeddings will be unavailable, so test retrieval with your chosen configuration.

A local proxy may still forward data. Check voice, media, plugins, diagnostics, tools, webhooks and external services separately. Enforce egress rules at the network boundary, inspect the destination's retention terms and use synthetic data for verification. A model setting alone cannot certify data residency.

## Data handling and spending

Self-hosting controls where the application runs. An external model may receive conversation history, files, tool results and browser images. A screenshot can reveal information outside a password field. The [browser script](../artifacts/api-server/src/lib/browser-operator-script.ts) clears password fields for capture and restores them afterward. This does not cover every custom control or sensitive page.

Use separate secrets and databases for each installation. Keep the encryption key separate from encrypted backups. Review provider retention and regional processing before sending private data. Check model fallbacks, external tools and embedding routes when selecting [local models](local-models.md).

The daily warning defaults to 1,500,000 tokens per UTC day. The stop defaults to 2,000,000. Explicit `LUKAS_TAGESBUDGET_STOPP=0` disables the stop. This pauses subsequent unattended starts after usage is recorded. Operator turns are exempt. In-flight calls and independent providers can still incur charges. Use provider-side spending limits as well. See [spending controls](operations/README.md#spending).

## Recovery and verification

Record the outcome of an external action before retrying it. A timeout can follow a successful submission. Check the service's state and the action ledger before issuing a second request. Provider acceptance of a message does not establish delivery.

The repository includes checks for policy enforcement, token handling, memory filtering, public chat, SMS handling, restart behavior and tool descriptions. Tests using doubles cannot establish provider behavior, tenant isolation in a live deployment or resilience to a complete server loss. Rehearse restore procedures with synthetic data. Report sensitive findings privately.

**Code proposals.** Only authenticated Personal dashboard chat can call `read_code_proposal` with an internal proposal ID. File text requires an exact stored path and is returned in pages. The local decision is distinct from GitHub merge status. Optional `checkGithub` reads the linked pull request. This grants no approvals and makes no GitHub changes.
