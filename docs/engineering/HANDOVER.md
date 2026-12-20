# L.U.K.A.S. – Technical handover of 16.12.2026

**Note 17.12.2026:** basis is now `main`, no longer a session branch. Rules and open lines: [BRANCHES.md](BRANCHES.md). The following text is as of 16.12.2026.

## File tools and common input check on 16.12.2026

91f897a also processes uniform records for CSV and TSV. The local file suite increased from four to five passed cases. [Measurements and limitations](PAWBENCH.md#export-of-dataset-and-input-verification) . The use of the export tool in the product remains open.

ff08a94 checks the JSON arguments received as text in the common core. Personal and the offline adapter use the check before the tool call. Enterprise uses it before source search. Double keys and number overflow lead to rejection. Duplicate keys already converted by the provider into objects cannot be recognized afterwards. This check does not replace a tool-specific schema or authorization check.

npm run typecheck successfully including 166 UI tests. Seven SQL test scripts separately successfully with private PostgreSQL clusters. Enterprise regression running with PostgreSQL, Chromium at 390 and 1440 pixels and local model test double confirmed, among other things, zero searches performed on ambiguous arguments. The new request is now underway, after its unchanged audits, and no full coverage of all company processes.

## Local quality assurance on 16.12.2026

Starting with a5595a3, the file flow was measured up to 970c670. [Results, regressions and reproduction](PAWBENCH.md#file-tools-and-restart-on-16122026). Four out of ten development tasks passed. Error-free tool calls do not guarantee a correct file content. T033 again at 1.0, T054 without valid calendar file. The 15 pilot tasks remain unchanged, T104 is missing input, no paid calls and no changes to the demo.

npm run typecheck successfully including 166 UI tests, and the database checks were also run with one fresh, private PostgreSQL cluster per script. Seven successful processes without SKIP for requests, phone chats, callbacks, phone history, phone status, website metrics and work progress. External services were not the subject of this proof. Rootless Docker and Linger active. User processes ended the measurements after the end of the starting shell. No complete SSH failure simulated.

## Continued on 16.12.

- [Architecture and implemented capabilities](COMPARISON.md) and [Preregistration, blockers and estimate](PAWBENCH.md) . No paid run. Production systems unchanged.
- e6d33bd improves abstention in lexical retrieval. MEMORY_SPLIT=development or validation of the script artifacts/api-server/bench/memory-eval-sql.mjs 120 synthetic cases each from 20 separate identities with six question types: Direct Search, Unicode, Replacement, Disagreement, Unknown Field, and Missing Identity. 120/120, together 80/80 correct abstentions, MRR@8 for clear goals 1, no outdated hits. 0/40 Abstentions. The original test improves from 3/4 on 4/4 Same templates, validation meanwhile viewed, no measurement with embeddings. Inconsistencies are retrieved, their resolution by the model remains open.
- 1d51e30 secures personal enterprise skills by revision checking and line locks. Revocation of the pre-release, re-approval and validated invalid users with isolated PostgreSQL. No version history of any depth.
- ac87fb3 preserves unexplained steps in long orders and discards double batches atomically. restart in second process tested after SIGKILL. External actions remain to be reconciled.
- b7b166d checks all reference-level input files, and interruption after 25 checkpoints and continuation in the separate tmux process resulted in 25 reused and 125 retested tasks.
- 16bdee7 isolates the automatic checks. This host runs lukas-docker.service with Delegate=yes and Linger enabled for lukas. Docker always calls with --context lukas rootless. Test as UID 65534, only loopback, read-only root file system, seccomp active. CPU, memory and process limits read out in the container. npm run typecheck and the separate file test passed.
- Enterprise search in services/enterprise/sources.mjs rates 256 sections per page in the PostgreSQL cursor and holds five candidates. Timeout is treated as an error. Integration test with 501 newer sections failed before the change, then passed including exclusion of the employee, test with PostgreSQL 17, local provider doubles, Chromium 390 and 1440 pixels, and restart. No complete check of each button or all client boundaries.

### Local rerun

- 31Ce59(d) checks the actual provision of 135 working areas with 714 Files and isolates database and inference per task. 15 Tasks remain incomplete.
- 34ba27b detects English tool errors in learning logic, and two new tests failed before the correction and now pass.
- d15cda7 captures visible rounds and starts two previous development cases using systemd. [Results and limitations](PAWBENCH.md) . npm run typecheck including 166 UI tests in 28 files successfully. Repeated evaluation without inference reproduced both results. No official pilot started.

## Original findings and decisions


The baseline comprises 1180 versioned files. Ubuntu 24.04.5, 16 logical CPUs, 30 GiB RAM, 572 GiB free and Node 22.24.0 were measured on the Hetzner host. npm dependencies are usable. There is no proof of an earlier execution of npm ci alone. The system docker remains locked. A separate rootless service is ready for use.

The start-up commit was 47 commits ahead of main (41ff627). The successful Railway Enterprise demo at the time of testing was on enterprise demo according to deployment metadata 1c893b8ab. artifacts/api-server/src/enterprise-runtime.ts The comparison of the two service directories gives eleven changed files, including the runtime moved to the service. `git diff --stat 1c893b8ab:services/enterprise-demo 76a70b7:services/enterprise` The demo was checked exclusively by metadata and Git.

| Area | Implementation and limits |
| --- | --- |
| Staff | artifacts/api-server/src/lib/lukas-brain.ts builds prompt and history, selects tools, condenses older results, and processes toolbatches, images, and progress. work-progress.ts protects overlapping jobs with PostgreSQL advisory locks. External side effects still require their own confirmation after a crash. |
| Core | lib/lukas-core/src/agent/rounds.ts executes the model rounds. agent-loop.ts warns from the nominal time or token budget and stops 150 percent before the next round. lack of usage, a single large call and the separate closing round prevent a guaranteed cost limit. |
| Models | modell/model-router.ts selects profiles and routes. model-client.ts serializes, among other things, Responses, Anthropic, Google and local requests. continuation.ts encapsulates the continuation data. verbrauch/job.ts writes orders and individual documents asynchronously. No live verification of prices, outages, streaming or vendor compatibility. |
| Enterprise | services/enterprise/server.mjs, workspace.mjs and sources.mjS check identity, roles, source access and rights changes. Schedule dedicated databases per instance. No proven separation of clients in a shared database. Knowledge search evaluates authorized sections by page, and large stocks still require load testing. |
| Workflows and Skills | flow-worker.mjs orchestrates partial orders, runtime/supervision.ts checks structured judgments and limited learned steps on a fixed list. Staff also has skill-learning.ts, skills.ts and autonomy.ts. |
| Memory | Personal combined in memory-retrieval.ts full text, embeddings and lexics via RRF with age and source weight. Enterprise uses shared lexical search, proprietary connector rankings and SQL permissions. No evidence of equivalent semantic search. |
| Surface and operation | Personal on artifacts/lukas-ui, Enterprise with index.html, workspace.js and operations.js. Browser service on services/browser. Supervisor, Healthcheck, Consumption and Events are available. No load or failure release. |
| Benchmark | bench/paw/turn.ts Calls the personal controller with its own prompt and list_dir, read_file, write_file Common loop, limited capabilities. Details in [PawBench](PAWBENCH.md). |

84e8a76 separates model continuations, 484e7a4 corrects the handling of SWE sub-reports, 4303447 moves loop, search and skill exams to the core.

## Changes and QA

- 7f20e55 and 9777867. The enterprise tests were previously passed despite 53 failed inserts due to missing measurement tables. The fixture runs migrations 0007 and 0013 in the temporary scheme and requests at least one receipt with completed order. Warnings in job.ts no longer contain raw DB error parameters, 28 documents linked to input tokens in the last browser run, no warning about missing tables, the number is run-dependent, no guarantee of completeness.
- 3914190Fixed profile route before the first call, no model fallback, no additional language polish and no experience or emotion writing operations for scopedExecutorInvalid JSON, null and arrays do not reach execution. check-vision.mjs uses the real controller with test doubles for model and tools.
- f8b2beb. NFC normalization of request and candidates. top-1 increased from 4/6 on 6/6 For six controlled place names with decomposed Unicode characters versus compound spellings. test in check-core.mjs. check-roadmap.mjS that duplicate IDs do not degrade rank.
- 84896de. The response adapter lost sources in the toolless closing round. The new test failed first due to the lack of feedback about the dual search. Now results are preserved as JSON-labeled data. In the test, four rounds of models, two searches executed, one duplicate suppressed, and agent quality with real model remains open.
- ENTERPRISE_MAX_MODEL_ROUNDS allows 2 to 6, standard 3, additional rounds only for complex requests, new non-empty sources, measured consumption and time reserve. 60-second signal and daily limits remain relevant. More input tokens can generate additional costs. The signal does not necessarily interrupt an already running connector.

## Reproduction

`npm run typecheck` successfully completed before and after the changes, including 28 UI test files with 166 tests and, most recently, 79 core tests. The dependency check reported 32 moderate and no high or critical findings.

For Enterprise first `node services/enterprise/build.mjs`, then `ENTERPRISE_BROWSER_TEST=1 node services/enterprise/regression.mjs` with DATABASE_URL Only on an empty, disposable loopback database. Keep port 18087 free. Used was a temporary PostgreSQL-17 cluster from @embedded-postgres/linux-x64 17.0.0-beta.14 and Playwright Chromium Headless Shell 1243.tmp/lukas-qa/test.sh On this host, the temporarily unpacked browser libraries are located under /tmp/lukas-qa/libs/usr/lib/x86_64-linux-gnu.

Real HTTP, SQL and Chromium interactions with controlled test accounts. Sign-in, design change, log-out and spread at 390×844 and 1440×844. Mobile additional three provider guides, input field clearing, workflow and diagnostics. Server checks include parallel initial activation, expiration, roles, document access, revocation, signatures, skill installation and one-time reboot release. Model vendors and external services are test doubles. No test of all buttons, no real iOS/Safari.

## Approval status and next work

1. **No production release.** Fully test customer limits for database and retrieval, rights change during ongoing work, deletion including logs and backups, and prompt injection via sources. Labelling as data alone does not provide complete protection.
2. Record errors in document storage as an operating metric. implement full cost reserve including financial statements, reviews, repetitions and missing usage before a fee-based approval.
3. Measure enterprise knowledge search with legacy over 500 chunks and segregated accounts. Test correction, expiration, source trust and skill rollback. Extend UI coverage to all roles and failure situations.
4. Isolated benchmark runner and restart to [PawBench](PAWBENCH.md), and only then catch up on a pilot budget. A robust comparison of autonomy, reliability and cost per success is pending.

## Review with PostgreSQL

Successful all five SQL checks in the volatile local cluster with separate databases and cleaned process environment. For repetition, use ADMIN_DATABASE_URL exclusively on a disposable cluster and run the five node scripts from .github/workflows/checks.yml.

| Scripture | Test scope |
| --- | --- |
| lib/db/check-migrations.mjs | Reinstall and upgrade against the expected scheme |
| artifacts/api-server/scripts/check-usage-case-study-sql.mjs | asynchronous receipts, archive, alarm, checkpoints, full text |
| artifacts/api-server/scripts/check-skill-learning-sql.mjs | Persistence of import, sample and transport with controlled results |
| artifacts/api-server/scripts/check-instance-bus-sql.mjs | Stop and emergency stop between instances |
| artifacts/api-server/bench/memory-eval-sql.mjs | productive search without embedding service on controlled facts |

The SQL retrieval reproduced the [versionierten Bericht](../../artifacts/api-server/bench/results/memory-eval.json) unchanged. 18/18 regular questions and 10/10 previously held questions with target hits in the top five, middle reciprocal rank 0.963 for the regular questions. Four out of four new versions found, and no replaced fact in the tested set of results, only 3/4 correct abstentions, and the debugging showed a mere name match for a question about another person. This is an irrelevant call, not a measured hallucination of an answer, and the ten supplementary questions have now been accepted and will in future be treated as regression. For new thresholds, use a fresh, independent test set with people and relationships of the same name.

## Budget audit of 16.12.

The shared model client can reserve a maximum amount per call before shipping. The [Budgetbericht](BUDGET.md) describes activation, parallel testing, failed bookings and limits. Regular enterprise regression with PostgreSQL, Chromium and vendor test services, and npm run typecheck including 166 UI tests passed after the change.

## Evidence of the Enterprise Independent Audit

Previously reducing a JSON string to 6000 characters could lose last sources and generate invalid data. review-evidence.mjs limits serialized data per source. Up to three hits per search call are obtained Source, Extract and Cut. If the space is not sufficient even for short extracts, the worker ends the job without authorization before the examiner reservation. The actual judgment of an external model is unmeasured.

The review-evidence.test.mjs test is integrated into the enterprise regression, checking six search groups with special characters, Unicode, cuts, last source and capacity overrun. The complete local regression with PostgreSQL, Chromium and simulated provider responses was then successful. The test proves the structure and limitation of the data.

## Order limits, audit of results and external actions

Stand according to 648a3c1. [File verification measurements and limitations](PAWBENCH.md)The raw private files remain outside the repository.

- f8c9917 and 648a3c1 check the structure of generated text files before replacing them and block unchanged errors in the file broker.
- e66282c replaces process-wide result references with a job-based filing with its own key. Three previously failed tests showed that a child task could read and overwrite cache entries from the parent task, and additional tests cover parallel executions, missing context, and delayed recalls after termination. If the tool list is limited, then the shortened results only point to available requests, and the existing coding adapter received the same filing context.
- e05d63b serializes reservations of identical actions in PostgreSQL. Previously, the parallel test failed. After that, exactly one execution, twelve repetitions during the open reservation blocked. Unclear provider status prevents restart. Recalls are test functions, protection is provided for the action book and identical fingerprints, and intentional repetitions are possible after successful completion, and external systems do not guarantee a one-time execution.
- 49f5703 checks documents even after the last rewording. The test distinguishes mail server acceptance and delivery, empty documents and blocked or unclear actions. German text recognition only records known wording. An assignment of each statement to the specific recipient in several actions of the same type is still open.
- ec998a8 discards unoffered features and invalid JSON objects before dispatch. Checked model responses in dashboard, agent core, phone channel, and public mode. Checking covers tool name and argument form. The complete technical validation remains the task of the individual tools.
- npm run typecheck successfully included 166 UI tests, and the database checks skipped there ran separately with local disposable clusters for requests, phone history, website metrics, owner chat, callbacks and process abort recovery. SQL regression to the action book was also successful, enterprise regression with isolated responses and browsers after the first separation of the results repository was successful, no real phone calls or messages.

## Change of strategy after failure

487f542 adds a hint in the dashboard and personal loop after two successive unsuccessful rounds with the same toolname and argument text unchanged, and another identical call is blocked before the dispatch. Changed arguments continue to pass the normal test, the lock is valid per turn and only in the case of directly successive failures, and the permanent protection of external actions remains independent of this. The recognition also uses the existing textual heuristics and does not cover semantically equivalent variants.

Controlled tests in check-chat-access.mjs and check-tool-batch.mjS tested dashboard, agent core, phone channel, mixed batches and corrected arguments. npm run typecheck including 166 UI tests as well as the isolated recovery check. [Lokal gemessene Wirkung](PAWBENCH.md) at T054 was lower consumption without a solution. The generalization to previously unseen tasks remains open.
