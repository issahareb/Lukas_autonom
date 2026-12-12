# L.U.K.A.S. Enterprise Preview

Isolated Node.js prototype, no imports from production Lukas and no production credentials. Requires Node 20+. Run from this directory with DEMO_ACCESS_KEY set to a strong random secret and `node server.mjs`. Serve behind HTTPS. Do not expose a production database or owner integrations. Dashboard lets a trusted demo operator switch synthetic identities; this is not production authentication.

Slack: create a dedicated test app, configure /lukas command URL to HTTPS /slack/commands, install in a test workspace, set SLACK_SIGNING_SECRET, SLACK_TEAM_ID and SLACK_USER_MAP (JSON object mapping real test Slack user IDs to demo-0 through demo-9). No production data. Test /lukas knowledge Projektstatus and /lukas mail Postfach with two differently mapped users. Requests are verified with HMAC and timestamp, unknown users denied, replies ephemeral. Replay and audit state is process-local. Do not use shared demo key as production identity.

## Acceptance before customer live pilot
- Real identity via OIDC and per-user permission assignments; tenant and document ACLs enforced before retrieval and at every tool execution.
- Persistent PostgreSQL audit, queue, budgets, idempotency, rate limits and approval workflow.
- Existing Lukas agent runtime adapter with scoped tool sets, model router and real token telemetry. Never reuse private owner memory.
- Separate mailbox OAuth with read-only scope first; explicit approval for external writes.
- Obsidian Markdown ACL-aware indexing, ClickUp/Fathom sync with source IDs and deletion handling.
- Slack integration test, Teams adapter, mobile access, Mac deployment with launchd/backup/health checks.
- Test negative authorization, prompt injection, revoked accounts, replay, concurrent workers and recovery.

Current preview uses static synthetic answers, fixed roles and in-memory state. It is not a live LLM demo and has not been deployed or tested end-to-end.
