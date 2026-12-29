# Personal chat commands on Railway

The optional `railway` backend replaces SSH for the Personal `execute_command` tool. [Media export](MEDIA-EXPORT.md) uses local FFmpeg and needs none of these settings. [Studio development](RAILWAY-DEVELOPMENT.md) has its own lifecycle, token and spending controls.

## Before enabling commands

1. Use a dedicated, empty Railway project and environment with Sandbox access. Keep production, Studio, shared secrets, linked services, private data and other users' sandboxes out of it. Set an independent provider spending limit appropriate for your installation.
2. Issue a **project token** scoped to that environment. Keep it in the server's secret manager as `LUKAS_COMMAND_PROJECT_TOKEN`. Never enter it in chat, the browser, a command, a build argument or a repository.
3. Set `LUKAS_COMMAND_PROJECT_ID`, `LUKAS_COMMAND_ENVIRONMENT_ID` and a positive `LUKAS_COMMAND_DAILY_MICROUSD`. Use a separate, authenticated browser service via `LUKAS_BROWSER_URL` if needed. No VPS key is required.
4. Set `LUKAS_EXECUTION_BACKEND=railway` and restart the API. To stop accepting commands, select `disabled`. A missing budget or invalid setting prevents new Railway commands. The old Docker and SSH settings do not act as fallbacks.

A new isolated VM can incur charges. The server requires the R2 action policy, verifies the token scope, rejects occupied targets, and reserves 60,000 micro-USD per start attempt in PostgreSQL. For example, 120,000 permits at most two admissions per UTC day. Failed attempts retain their reservation. This is a conservative software estimate. Railway bills actual resource usage separately. Leave the feature disabled when zero additional spend is required.

## Boundaries and cleanup

Each command gets a fresh VM with one CPU and 2 GB RAM. A fixed outer invocation feeds the script via stdin to a digest-pinned Node.js 22 container with no network, elevated capabilities, host mounts or production credentials. Temporary files under `/tmp` disappear with the VM. Shell commands cannot share state across calls. Keep secrets and personal data out of scripts. The Railway service necessarily receives the script.

The server checks isolation before writing or running the script. It requests VM deletion after success, timeout, cancellation, failure or emergency stop. Railway also gets a five-minute idle deletion policy. A single database slot prevents simultaneous launches across app replicas. Crashes or uncertain creation/deletion leave the slot occupied across restarts.

If blocked, pause commands and drain active requests. Check the operation, start time and sandbox ID in `lukas_railway_commands` against the dedicated project's activity. Confirm that there is no pending creation and that any matching sandbox has been destroyed. Do not delete unknown resources. Only then may an operator clear `operation` and `sandbox_id` for that exact operation, leaving the reservation and day intact. If ownership or cleanup is uncertain, keep commands paused.

## Offline verification

Run `node --import tsx --test scripts/development/railway.test.mjs` for transport checks. With a disposable loopback PostgreSQL instance configured via `ADMIN_DATABASE_URL`, run `node artifacts/api-server/bench/regression/host-command-policy.mjs`. These tests use injected provider fixtures. They do not provision real resources or confirm live provider availability.
