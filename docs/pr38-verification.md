# Review of PR #38, 5 November 2026

## Tested stand

- PR: https://github.com/issahareb/Lukas_autonom/pull/38
- Starting point: `0f7e3a0b599e31f07225219e8a7f75c54a8ca7fa`.
- Last PR commit: `68953dea39185bd34b98addc23b579f081b6ee0f`.
- Current `main` at the check: `724c7e375ce34142f65a1ab50dc7cefcc03cd508`.
- PR #38 has merged at 01:10:48 UTC since 4 November 2026, is no longer open. `git diff 68953dea 724c7e3` is empty: PR ending and current main branch have the same tree.
- This check does not change `main`. corrections are on a separate branch.

## Confirmed measurements

The existing benchmark was first executed against its included baseline and after the corrections, additionally directly against the complete original Git reference:

```sh
cd artifacts/api-server
LUKAS_BENCH_BASELINE=0f7e3a0b599e31f07225219e8a7f75c54a8ca7fa \
  node bench/tool-routing.mjs --output=/tmp/lukas-routing-git-baseline.json
```

The archived baseline contains extracted declarations instead of the full `lukas-tools.ts`. The additional run with the long SHA bypasses this archive and reads the original files with `git show`. Both runs deliver the same sizes. The built-in schemes used are compared in the test by `deepEqual`.

| Comparison | Before | Afterwards | Reduction |
| --- | ---: | ---: | ---: |
| 12 Equivalent Cases, Scheme Bytes | 127.360 | 30.991 | 75.6666% |
| 11 cases with specific task, Schema-Bytes | 95.506 | 29.588 | 69.0197% |
| Website requests, definitions | 11 | 3 | 8 less |
| Missing task parameters, definitions | 42 | 2 | Less than 40 |

All twelve schema selections are passed. The measurement uses the real OpenAI response serialization, but simulates the provider. The two bytes `[]` in the tool-free case are part of the benchmark count; the telemetry counts zero bytes in the omitted tool field, which does not affect the reported magnitude, but must be taken into account when matching with production telemetry.

The case mix is not a productive frequency distribution, no paid model calls or phone calls for this check have been started. The existing live report reports a skipped run and does not provide proof of production.

## Two proven problems and corrections

### Resume chooses the wrong model profile

In a continuation with empty call history but working journal, tools and prompt modules were loaded from the stored code job, whereas the model selection received only `weiter` and no previous job, and chose `fast` instead of `code`. The new test against the real dashboard route failed with `'fast' !== 'code'`.

Dashboard and `runLukasTurn` now pass the already resolved `routingTask` as a continuation order to the model router. The completion call of the central loop also uses this order. Explicit profile specifications are maintained. The new test passes for both entry points with journal and without history.

### Discovery reactivates previously omitted access siblings

`Lies mein E-Mail-Postfach` initially omitted `email_send` correctly, but after `EMAIL_USER fehlt`, the loops only saved the names of the schemes that had just been offered and removed from their lock list, so a subsequent discovery could re-record `email_send` as a scheme. The new test reproduced this in the real dashboard loop.

The access lock now provides the full affected tool group, even for initially omitted Mail-/SSH-Werkzeuge. Both loops use these names when merging discovered schemes. New tests pass for both entry points. This change concerns schema promotion; it does not replace access control in the dispatcher and does not claim a new dispatcher-wide execution block.

## Testing performed

Local area: Node `24.22.1`, npm `11.9.0`installation from the lockfile with `npm ci --no-audit --no-fund`The existing GitHub-CI uses Node 22.

| Test | Result and limit |
| --- | --- |
| `npm run typecheck` on unchanged merge | Exit 0; libraries, API, existing regressions and 131 UI tests consisted of 22 files |
| `npm run typecheck` with corrections | Exit 0; including new tests in `check-chat-access.mjs` and re- 131 UI tests |
| `npm run build --workspaces --if-present` | Exit 0; API, Dashboard, Landingpage and Mockup Built; Existing Vite Alerts to Big Chunks |
| `node scripts/check-chat-access.mjs` | Real HTTP-/Brain-Schleifen ; Routing, theme change, discovery, parallel reads and result order; new error cases passed |
| `check-tool-batch.mjs`, `check-work-progress.mjs` within the API suite | Bounded Reads, Writing Limits, Stop/Abort, Waiting for Current Siblings; Journal Passed Before Dispatch, Uncertainty, Source Limitation, Lock and Error Cases |
| `npm run bench:offline` | Exit 0; 97, 2/100 to 57 of 100 weight points measured; no complete evidence of completion |
| Offline partial results | Two memory cases only rank 2; technique reports 29 moderate dependencies. no new defect confirmed by PR #38 derived from it |
| `npm run bench:integration` locally | Exit 127 before migrations: `initdb: command not found` ; local real PostgreSQL not available |
| `python3 -m compileall -q vps/` and `python3 vps/check-requirements.py` | Exit 0; existing references to optional modules only existing on the server |
| `git diff --check` | Stocks |

The original CI run on the last PR commit was checked including the job logs: https://github.com/issahareb/Lukas_autonom/actions/runs/41751816145

There are: Neuinstallation/Upgrade of the migrations, real telephone memory and the PostgreSQL-/Browser-Integrationslauf The log confirms explicitly `PASS PostgreSQL work progress`: deployed schema, two-process lock, SIGKILL approval, and persistent unclear step after process restart, which is an existing CI proof at the original status, not a re-localized SQL result for the corrections. The also successful routing CI run is https://github.com/issahareb/Lukas_autonom/actions/runs/41751816116 The previous automatic code review only referred to `334d36b`, not to the last PR commit; it does not replace this exam.

## Call paths and remaining integration risks

| Area | Confirmed in code / regressions | Remaining limit or risk |
| --- | --- | --- |
| Model routing | Dashboard and central loop use existing profiles and fallbacks; journal continuation now consistent; explicit profiles and vision remain active | Model availability and actual task quality were not measured live. additional discovery rounds may take time and tokens |
| Permits | `executeLukasTool` resolves built-in `mcp_call` aliases recursively and checks the canonical tool policy with unchanged context. MCP risk levels are updated at catalog load; Policy-/Consent-Regressionen pass | Smaller schema lists are not an authorization limit. `mcp_call` remains a generic dispatcher; server-side approvals and contact checks remain necessary. Explicit tools are not automatically extended by schema discovery |
| Reading batches | Only the fixed allowlist can overlap, by default four and a maximum of eight. results remain in model order. `email_read`, browser, shell, shipping, call, unknown tools and MCP calls form boundaries | Only reads already requested by the model together benefit; no automatic decomposition of dependent tasks. |
| Telephony | Checked for call, callback status, scheduling and cancellation. `ruf_an` continues to reach `starteAnruf`, Kontakt-/Anrufberechtigung and existing owner grants; write paths are not parallelized | No Live-Telnyx-/SIP-Nachweis. Live session uses `systemPromptOverride` and intentionally doesn't get a private working journal. |
| Resumption of restitution | Dashboard and private brain conversations as well as `autonomie` reach `withWorkProgress`. Planung/Start is saved before dispatch, `started` is restarted after `uncertain`; no direct automatic replay. Conversation-FK deletes journal with chat | `returned` / `answered` do not prove professional success. The model must check external status documents; the journal code does not guarantee an external action executed exactly once |
| Operation | Versioned migration 0012; `start:deploy` runs `db:deploy` before API launch. SQL-CI successfully on original status | Missing table or failed journal DB blocks private work turns with active journal. An additional PostgreSQL connection is maintained per active scope; no production load measurement |

The `LUKAS_TOOL_CONCURRENCY=1` and `LUKAS_WORK_PROGRESS=false` switches are present; no production configurations, access data or main branch refs have been changed.
