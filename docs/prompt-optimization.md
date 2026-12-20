# LUKAS: Tool and context optimization, 4 November 2026

Comparative basis: `0f7e3a0` on `main`. LUKAS continues to use its existing OpenAI connection and model selection. Anthropics [Prompting-Empfehlungen](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices) serve as an architectural source; no change of provider has been installed.

## Implementation

- Dashboard and `runLukasTurn` use the same continuation rule for model selection, tool selection and prompt modules. New themes do not inherit tools from the last order. “Continue” retains the original order. The context goal is also based on this active order.
- No complete catalogue with missing task parameters. The basic scope is `mcp_find_tool` and `mcp_call`. Simple greetings don't need tools and additional journal access. Subject modules are added as required; for example, a mailbox query does not receive a shipping tool.
- Discovery reloads up to eight full definitions per turn. Explicit subagent tool lists and public call boundaries are not extended. Tools locked after access errors are not re-enabled by Discovery. MCP risk levels are loaded further; the existing policy gates remain in the dispatcher.
- Independent, tested reads run with four parallel calls by default. Results retain the mapping and order of model calls. Write actions, shell, browser operation, unknown tools and MCP calls form sequential boundaries. `email_read` also remains ordered because it notes the origin of mail links for later approval checks.
- Modular prompts contain short XML blocks for tool execution as well as matching Code-/Telefonbeispiele. Existing OpenAI mindsets, caching, result consolidation and memory retrievals are reused.
- `lukas_arbeitsfortschritt` stores the current private order and its actual tool steps. planning and launch are stored confirmed before the action, results afterwards. A session lock prevents simultaneous editing of the same journal area across multiple processes. “Continue” loads up limited documents. A step that is unclear after a crash becomes `uncertain` without automatically re-executing saved actions. A tool response is called `returned`, a formulated response `answered`: none of these states claims professional task success. Chat journals are bound by a foreign key and are also deleted when the chat is deleted; a running move cannot recreate them afterwards.
- The journal is for owner chats and autonomous runs. Explicit third-party system prompts don't get private journal content. Simple small talk moves bypass it. The new versioned migration belongs before the server starts. `LUKAS_WORK_PROGRESS=false` disables the journal; `LUKAS_TOOL_CONCURRENCY=1` disabled parallel tool execution.

## Measurements and limits

`npm run bench:tools -w @workspace/api-server` builds the previous and new selection paths from the real source files, using identical built-in schemes and the actual OpenAI response serialization, examining twelve different tasks, and all results are in [tool-routing-results.json](tool-routing-results.json).

The percentage reduction indicated therein refers to the sum of serialized UTF-8 bytes in these equilibrium cases, not to the frequency distribution of productive requests. The case without task parameters is shown separately because it previously supplied the entire catalogue. Schemas can save tokens; however, byte numbers do not yield identical token, cost or latency savings. The measured local selection and serialization time is not a live response time.

The existing consumption log already stores provider tokens, cache shares and duration per model call. For OpenAI, additional tool count, schema characters and UTF-8 bytes are now recorded after the actual response serialization. Tool or prompt content is not written into telemetry.

`npm run bench:tools:live -w @workspace/api-server -- --allow-paid` is a separate, limited OpenAI comparison with three repetitions per case, changing execution order, reported tokens, cache shares, task success, and median latency. Tools provide controlled test data; calls, messages and production changes are not executed; costs of all trials are included in tokens per successful task; comparison is only valid for full pairs with the same actual models. The run never starts automatically in CI.

Locally, no existing OpenAI access is configured, so the live run is explicitly noted as skipped in [tool-live-results.json](tool-live-results.json), and real token savings, productive latency and productive task success are still not proven. No access data has been changed.

## Verification

The regressions check both real entry points, theme changes, sequels, discovery, parallel reads, result allocation, approvals, and private overrides. Additional tests will check writing limits, terminating behavior, recovery, unknown action outputs, journal writing errors, and source limitation.

After real deployment migrations, the integration run also performs a PostgreSQL test with two processes: ongoing work locks the second process, SIGKILL releases the connection lock, and a new process sees the unclear stored step. Model and telephone end-to-end exams are not replaced by this.
