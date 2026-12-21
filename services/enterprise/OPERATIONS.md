# Operating an enterprise demo

In the cockpit, the system assistant shows its own readings of the last 24 hours, and can neither execute commands nor access the contents of chats or documents. He sees his own question, the names of the configured models, the last revision, connection states and aggregated consumption data. The diagnosis counts as a job. The status display does not prove successful external login.

In the workflow builder, add two to four agents, sort them, and save the workflow, each pass has its own conversation context, and the agents read only shared sources, and each step involves one task, and a saved order is not an approval. The privileges are checked again each time the pass is completed, and in the event of termination, steps already completed may be charged.

## Authorisation and return

In a railway deployment, the new container checks the database access before switching and processes a synthetic test file in its own temporary database scheme. It answers model requests locally and discards unexpected network destinations. The protocols contain `Enterprise offline workflow PASS` and `Enterprise offline diagnosis PASS`. The table `enterprise_releases` identifies these checks with `offline-v1:`. They confirm internal processing. The accessibility and quality of the real models remain unchecked.

If there is an error, the public listener remains closed. Continue the existing version until the successful health check. Automatic restarts do not run paid model tests. Regular user jobs and the deliberate approval of new models in the cockpit can still cause model costs. [Manual checks](README.md#betrieb-und-prüfung)

To restart the cockpit, as management, select the runtime and confirm it within one minute. The supervisor restarts the application process. Database and hosting remain operational.

If there is an error after switching to the demo Railway service, select the last successful deployment and re-deploy it after approval, then check /health and the login interface. If you have a code rollback, you don't reset volumes or re-create invitations, and a full data rollback requires a verified backup and separate approval. Newer changes may be lost.

## Creating teams

Register an Azure bot for exactly one tenant using the route / api/teams/messages. Store ENTERPRISE_ENTRA_TENANT, ENTERPRISE_BOT_CLIENT and ENTERPRISE_BOT_SECRET in hosting. ENTERPRISE_TEAMS_USERS includes a JSON mapping of Entra object ID to local user ID. The personal chat accepts the agent ID followed by the question, such as “analyst What are the priorities?”. The bot does not activate invitations. Unlinked, blocked and expired accounts do not get access. Acceptance requires a real tenant, a Slack workspace and a shared mailbox.

## Model change and testing

Set both `ENTERPRISE_ALLOWED_MODELS` and `ENTERPRISE_ADDITIONAL_MODELS`
deliberately. Stop intake, finish pending jobs, restart every replica and
verify the choices as an employee before resuming. Keep the installation on
one approved deployment and database. Do not mix workers with different model
lists. The daily limits still apply. The model catalog cannot check current
prices, provider credit or whether a particular data transfer is acceptable.

**Included models.** The current boot list takes precedence over historic
startup defaults. When an included OpenAI model and its server credential are
configured, the catalog can offer compatible additional models. These require
an owner decision under **Plugins → AI providers & models** and a successful
hosted test on the selected model. The probe may incur a charge. An automatic
catalog refresh never starts that test. A simultaneous second approval is
held during the three-minute reservation. If a probe loses its reply, review
the provider activity and the ledger before explicitly trying again. A
failed deployment check overrides prior approval for that deployment marker.
A model that disappears from a refreshed catalog loses its catalog route.
An eligible model can become available again when it returns and the
original decision and completed test are still present.

**Updating old installations.** Earlier builds seeded the first deployment
list into the table of approved models. That row alone cannot authorize an
additional model. A matching completed owner test must still exist in
`enterprise_runs`. Missing evidence leaves the route disabled. Recheck
outstanding decisions and any custom automatic tiers. Restarting never spends
money to recreate missing evidence. The three automatic tiers use only active
choices. Include the exact model in the deployment list if you need to make
it a current base model.

**Personal keys.** If the operator permits them, account holders can store
their own keys for OpenAI, Anthropic or Google. Encryption is tied to account
and provider. The owner reviews model identifiers without seeing keys.
Personal keys use separate controls. For local models only, disable key
providers, clear external model settings and remove unused external keys.
Disconnecting a personal account removes its saved key and resets its
associated preferences to automatic. Revoke the key with its provider
separately. Changing configuration does not revoke credentials.

**Saved choices.** When a selected model disappears after an upgrade,
the agent waits for a new selection. Choose a permitted model or explicitly
return to automatic routing. Check group chats, saved workflows and connected
channels too. A selected provider can receive relevant history and sources.

Saved workflows use a PostgreSQL queue with one checkpoint per result, one job is consumed per step, and the independent verification by an included OpenAI model consumes another. An unclear running step is stopped after five minutes. Check the progression before restarting. Results are available for up to 24 hours and are blocked if access rights are changed. The learning statistics contain fixed check steps, no response texts.
