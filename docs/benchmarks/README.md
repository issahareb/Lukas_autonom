# L.U.K.A.S. benchmark reports

[Results and costs](https://issahareb.github.io/Lukas_autonom/) · [Machine-readable results](../../benchmarks.json)

| Latest report | What was measured |
|---|---|
| [WildClawBench · GLM-5](wildclaw-glm5-2026-12-21/README.md) | 48.435% mean across 60 tasks. The [previous run](wildclaw-glm5-2026-12-20/README.md) averaged 46.508%. |
| [τ²-Bench (Tau2-Bench) · Exgentic](tau2-2026-12-21/README.md) | Retail, Airline and Telecom. DeepSeek V4.1 Flash as agent. It solved 242/278 with DeepSeek as customer and 180/278 with GPT-4.1. The output cap also changed. |
| [Claw-SWE-Bench · fixed xhigh](claw-swe-xhigh-2026-12-19/README.md) | 270/350 initially and 277/350 after technical rechecks of the same patches. |

## How to check the published results

[English introduction](../../README.md#how-it-is-tested) · [Deutscher Einstieg](../../README.de.md#wie-hier-geprüft-wird) · [Independent run](#independent-run)

**All L.U.K.A.S. results here are first-party measurements.** The
[request to the benchmark maintainers](https://github.com/TokenRhythm/claw-swe-bench/issues/5)
is an invitation. The project has no independent result to report yet.

## Check the records offline

From a clean checkout, with Python 3.11 or newer, run the following command.
The seven checks take their inputs from this repository. No dependency
installation, account, model request, Docker service or benchmark run is needed.

```sh
python3 scripts/check_docs.py
```

The command compares the English and German introductions and operator guides,
runs the individual checks below, then checks the headline tables against the
records. It exits with a nonzero status on a discrepancy. Anyone can inspect a
single check or run it directly with `python3 -I -S -B path/to/verify.py`.

| Evidence | What a reader can check |
|---|---|
| [τ²-Bench](tau2-2026-12-21/README.md) · [CSV](tau2-2026-12-21/cases.csv) · [Check](tau2-2026-12-21/verify.py) | Two sets of 278 cases, missing grades, agent and customer costs, and an unofficial comparison with published results. |
| [WildClawBench, third run](wildclaw-glm5-2026-12-21/README.md) · [CSV](wildclaw-glm5-2026-12-21/results.csv) · [Check](wildclaw-glm5-2026-12-21/verify.py) | All 60 paired scores, task checksums, deadlines, tokens, search charges and the cost bound for one unsettled request. |
| [Claw, fixed effort](claw-swe-xhigh-2026-12-19/README.md) · [CSV](claw-swe-xhigh-2026-12-19/results.csv) · [Check](claw-swe-xhigh-2026-12-19/verify.py) | Task IDs against both pinned lists, original and revised counts, usage and normalized price. Patches, raw responses and grader logs are private. |
| [WildClawBench, earlier runs](wildclaw-glm5-2026-12-20/README.md) · [CSV](wildclaw-glm5-2026-12-20/results.csv) · [Check](wildclaw-glm5-2026-12-20/verify.py) | All 60 scores, five replacement attempts, both means, charges and sensitivity to the audio judge. Original responses and evaluator logs are private. |
| [Grok, known records](grok-4.7/README.md) · [Data](grok-4.7/data/summary.json) · [Check](grok-4.7/verify.py) | File hashes, expected answers, scoring from retained responses, call counts and reported costs. |
| [Grok, dynamic records](grok-4.7-dynamic/README.md) · [CSV](grok-4.7-dynamic/decisions.csv) · [Check](grok-4.7-dynamic/verify.py) | Costs per correct answer, paired differences and uncertainty from the supplied grades. Raw model responses cannot be regraded here. |
| [Access and restart tests](../engineering/six-hour-checks/README.md) · [CSV](../engineering/six-hour-checks/observations.csv) · [Check](../engineering/six-hour-checks/verify.py) | Timing, cumulative counters, planned restarts and expected HTTP errors. No request-level traces or production availability data. |

The checks depend on the files in the chosen commit. They cannot establish
who produced those files or independently confirm a provider bill. Record the
commit with `git rev-parse HEAD` and disclose any local changes.

### Reading the Claw numbers

On 19 December 2026 a single agent pass attempted 50 Python and 300
multilingual tasks. In [the task table](claw-swe-xhigh-2026-12-19/results.csv),
count only `1` as solved and keep all 350 rows in the denominator.

- **Initial** gives 270 passes from 347 reports and 3 tasks with no collected patch.
  This is the primary result.
- **Reviewed** adds 7 passes after retesting unchanged patches with adjusted
  dependencies or test resources. The agent did no additional inference.
- **Technical** adds 2 cases with parser discrepancies and 3 recovered patches.
  Keep these separate even when the supplementary outcome is favorable.

The [earlier adaptive run](../../artifacts/api-server/bench/swe/claw/results/lukas-v3-350-1.md)
survives only as a summary. OpenRouter credit ran out during 18 tasks.
Two already had solutions. Retrying the other 16 added 11 solves, taking
the count from 278 to 289. The check can guard these transcribed values only.
The reported USD 14.38 and [USD 21.77 reference price](../benchmark-costs.md)
cover retained attempts. Total key spend that day also included other activity.

For fixed effort, the [price calculation](claw-swe-xhigh-2026-12-19/README.md#cost-and-comparison)
uses fresh input, cached input and output separately. USD 24.37458726 divided
by 270 is USD 0.0903 per original pass. Dividing by 277 instead gives USD 0.0880
per reviewed pass. The measured provider charge of USD 16.07 excludes hardware.
The reference price is a way to compare token use. Different grading rules,
network settings, inference budgets and repeat counts still affect comparisons.
See the [three-run reference](https://claw-swe-bench.github.io/) for the other agents.

## Maintaining the public index

The [JSON index](../../benchmarks.json) lists six configurations. It gives the metric, cost scope and links to the underlying data for each. Fields named `percent` use a 0–100 scale. The WildClawBench mean includes partial scores. The τ²-Bench rate counts passes across all scheduled cases. Neither rate describes the other benchmark.

After updating the evidence and the run definitions in [benchmark_index.py](../../scripts/benchmark_index.py), refresh both introductions and the JSON. Review the rendered pages in both languages before publishing the static files. The build directory must be new.

```sh
python3 -I -S -B scripts/benchmark_index.py --write
python3 -I -S -B scripts/check_docs.py
python3 -I -S -B docs/benchmarks/site/build.py ../lukas-pages
```

The [public website](https://issahareb.github.io/Lukas_autonom/) serves the root of the separate `gh-pages` branch. Its six generated files include the English and German pages, stylesheet, data, sitemap and an empty `.nojekyll` marker. Updates to `main` do not automatically refresh that branch.

## Independent run

[Prepare the benchmark source from its public link](../../bench/README.md).
The starter requires no keys, does not execute upstream code and records the selected revision.

**This is a proposal for a separate, funded evaluation.** Checking the files
above starts no paid work. A reviewer should control the machine, credentials,
logs, grading and publication. A volunteer rechecking an existing CSV can
report an arithmetic review. An independent reproduction requires fresh execution.

1. **Declare the scope before starting.** Record the organization, funding,
   conflicts of interest, date, exact revisions and primary metric in a
   [review record](REVIEW-RECORD.md). Agree on a hard provider limit, storage
   budget and stop conditions. Choose an isolated runner with no production data.
2. **Freeze the software.** For the historical fixed-effort comparison use
   [L.U.K.A.S. `c2a9ed5`](https://github.com/issahareb/Lukas_autonom/tree/c2a9ed513d899c1352addc60a2becd89e8883625),
   [TokenRhythm `931b74f`](https://github.com/TokenRhythm/claw-swe-bench/tree/931b74f86bc3e087167672ddb63f85295025c251)
   and SWE-bench harness `4.1.0`. Follow the [five-step adapter guide](../../artifacts/api-server/bench/swe/claw/README.md)
   to check split hashes, capture setup details and preserve the raw evidence.
   If a different revision or model is required, label it a new experiment.
3. **Choose the comparison.** A `verified_mini_50` pilot is Python-only.
   A three-run comparison requires three fresh passes, each with the 50 and
   the 300 tasks, one attempt per ID per pass. Use separate run IDs, no shared
   memory and fixed `xhigh` requests to `deepseek/deepseek-v4.1-flash` through
   OpenRouter. Keep the 300-turn and 3,600-second caps identical. Record actual
   request settings, concurrency, images, registry and evaluator access.
   The historical evaluator changed package access and JVM settings mid-run.
   Freeze these choices in advance and disclose the resulting differences.
4. **Keep the first verdict.** Score the original grader result on all assigned
   tasks. Record empty patches, timeouts, missing reports and provider errors
   explicitly. They earn no credit in the primary numerator. Label an interrupted
   run incomplete. Report any retry or regrade separately with its reason and
   original patch digest. Never replace an attempt with the best retry.
5. **Leave an audit trail.** Copy the original logs and hashed private archives
   off the runner before teardown. For each pass share a rights-cleared manifest,
   outcomes including failures, billing basis and any omissions. Publish patch
   and grader evidence only where disclosure is permitted. Otherwise arrange
   controlled access for reviewers or mark that verdict unverifiable.
   Report each pass, range and mean only over complete comparable passes.
   The reviewer owns the conclusion and any public report.

### Other claims

For Grok, freeze the scenario set and the scoring rules before collecting
outputs. Include the same-model simple-prefetch control, all failures and
interrupted runs. Report the 60-case selection and the 90-case total separately.
A new reviewer should also use fresh cases to assess generalization. For access
and recovery, use the [separate Enterprise procedure](../engineering/INDEPENDENT-REVIEW.md).

## Engineering checks

### 29 December 2026

Repeated on [source revision d86695a8](https://github.com/issahareb/Lukas_autonom/tree/d86695a80a3fc22369b8cf3083778ba153c36b2e)
with Node 22.23.5 and PostgreSQL 16.15. No model was called.

| Area | Observation |
|---|---|
| Server and agent core | 71.46% of lines and 83.55% of functions. This driver did not exercise 68 of 363 files. The line share is lower than on 21 December, and CI fails below 70%. |
| Dashboard | 611/611 tests passed. Line coverage was 5,533 of 7,802 (70.91%). |
| Simulated year | Unchanged at 11/12 older facts, 6/6 latest updates, 10/12 notes and 2/6 unknown queries. |

**What the 2/6 means.** The search ranked an unrelated note first for four of
six unknown questions. The model does not receive such a note as a plain fact.
Five of the six results carried the notice "partial match, check the source and
leave missing facts open" and the sixth was empty. Of 32 answerable questions,
30 came without that notice. Whether a model then declines to answer is not
covered by this test.

### 21 December 2026

These local checks used [source revision 57086bc](https://github.com/issahareb/Lukas_autonom/tree/57086bced83486aae7800cf4562602e3349057e6),
Node 24.22.3, PostgreSQL 16.16 and Chromium with scripted external services.
They do not change any historical model score.

| Area | Observation |
|---|---|
| Server and agent core | [Coverage driver](../../artifacts/api-server/scripts/coverage-server.mjs) covered 73.19% of lines and 86.14% of functions. It did not exercise 59 of 296 files. Other test jobs can still exercise these files. |
| Dashboard | 298/298 tests in 41 files passed. Line coverage was 3,299 of 5,347 (61.69%). The separate browser suite passed 97 scenarios. |
| API routes | The static comparison found all 154 documented method and path pairs. Behavioral checks are separate. |
| Agent | 181 checks against the earlier behavior contract and 70 PostgreSQL and browser integration cases passed. These checks do not measure reasoning quality with a live model. |
| Memory | The small set returned 18/18 facts in the top five, with a mean reciprocal rank of 0.972. Held-out retrieval passed 10/10 and all 4 unknown queries returned no memories. |
| Simulated year | The latest unmarked update ranked first in 6/6 cases, up from 5/6. Older facts remained at 11/12 and multi-note retrieval at 10/12. The weak result on unknown queries remained at 2/6. |

The file count and tests changed between the two dates. A change in the
coverage percentage alone does not establish a regression. The simulated
year uses seeded timestamps. See the [independent review procedure](../engineering/INDEPENDENT-REVIEW.md)
for physical elapsed time and the [recovery procedure](../engineering/OFFLINE-RECOVERY.md)
for a separate database. A [security review brief](../engineering/SECURITY-REVIEW.md)
is available. A qualified independent review and customer pilot outcomes
remain open.

### 20 December 2026

These are dated checks of the [20 December 2026 source](https://github.com/issahareb/Lukas_autonom/tree/f64586a0fe43f16967d3020f296cc1611d37f820),
separate from the model results above. [CI run 931](https://github.com/issahareb/Lukas_autonom/actions/runs/50562659695)
records the server, API and memory checks. The UI coverage was computed locally
with Node.js 24.22.3 on that revision. The offline README command does not run
these suites.

| Scope | Observation and limit |
|---|---|
| Server | 74.05% line and 81.47% function coverage. Of 240 measured files, 45 had no coverage. [Coverage driver](../../artifacts/api-server/scripts/coverage-server.mjs) |
| Dashboard | 267 tests in 41 files passed. 3,146 of 5,209 lines covered (60.39%). Run `npm run test:coverage -w @workspace/lukas-ui` after installing dependencies. |
| API routes | [Static comparison](../../artifacts/api-server/scripts/check-openapi.mjs) found documentation for all 141 detected method/path pairs. It does not check permissions or live payloads. |
| Memory | [Small retrieval set](../../artifacts/api-server/bench/memory-eval-sql.mjs) with 20 current facts, 3 distractors and 4 superseded entries. Top-five hits for 18/18 queries, mean reciprocal rank 0.963. The earlier implementation also found the 10 held-out items. |
| Simulated year | [PostgreSQL fixture](../../artifacts/api-server/bench/long-term-memory-sql.mjs) with 2,958 notes. Top-five hits for 11/12 older facts. All 6 versioned updates suppressed superseded facts. The newest unmarked fact ranked first in 5/6 tests. Multi-note questions retrieved 10/12 required notes. |

**What happens when the information is missing?** In the small fixture all 4
unknown questions returned no memories. In the simulated year only 2/6 unknown
questions returned either an empty list or a first result outside the curated
facts. That second measure can count irrelevant noise as a success. Both tests
measure retrieval without embeddings. Neither checks the model's final answer
or demonstrates a year of operation.

Coverage records executed code. It gives no independent assurance of security,
reliability under load or customer benefit. See [local checks and requirements](../engineering/OFFLINE-REVIEW.md).
