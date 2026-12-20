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

The demo starts with the included models. Under Plugins → AI providers & models, each account can optionally store its own key for OpenAI, Anthropic or Google. The encryption is tied to the account and provider. Management checks new model identifiers, sees no keys and can change the three levels of automatics separately. The service queries the catalogues on a daily basis, provided that the provider allows it to be retrieved, it does not compare prices, and before switching, it checks current prices, data releases and suitability for tools.

If the provider is separate, the affected agents are set to automatic, the key is also revoked by the provider, and their own keys are removed on the next hourly pass after the access has expired. For your own agents, the selection also applies in group chats and connected channels. history and shared sources can be accessed by the selected provider.

Saved workflows use a PostgreSQL queue with one checkpoint per result, one job is consumed per step, and the independent verification by an included OpenAI model consumes another. An unclear running step is stopped after five minutes. Check the progression before restarting. Results are available for up to 24 hours and are blocked if access rights are changed. The learning statistics contain fixed check steps, no response texts.
