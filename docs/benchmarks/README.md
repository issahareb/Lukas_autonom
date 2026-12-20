# How to check the published results

[English introduction](../../README.md#how-it-is-tested) · [Deutscher Einstieg](../../README.de.md#wie-hier-geprüft-wird) · [Independent run](#independent-run)

**All L.U.K.A.S. results here are first-party measurements.** The
[request to the benchmark maintainers](https://github.com/TokenRhythm/claw-swe-bench/issues/5)
is an invitation. The project has no independent result to report yet.

## Check the records offline

From a clean checkout, with Python 3.11 or newer, run the following command.
The four checks take their inputs from this repository. No dependency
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
| [Claw, fixed effort](claw-swe-xhigh-2026-12-19/README.md) · [CSV](claw-swe-xhigh-2026-12-19/results.csv) · [Check](claw-swe-xhigh-2026-12-19/verify.py) | Task IDs against both pinned lists, original and revised counts, usage and normalized price. Patches, raw responses and grader logs are private. |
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

The [earlier adaptive run](../../artifacts/api-server/bench/swe/claw/ergebnisse/lukas-v3-350-1.md)
survives only as a summary. OpenRouter credit ran out during 18 tasks.
Two already had solutions. Retrying the other 16 added 11 solves, taking
the count from 278 to 289. The check can guard these transcribed values only.
The reported USD 14.38 and [USD 21.77 reference price](../benchmark-kosten.md)
cover retained attempts. Total key spend that day also included other activity.

For fixed effort, the [price calculation](claw-swe-xhigh-2026-12-19/README.md#cost-and-comparison)
uses fresh input, cached input and output separately. USD 24.37458726 divided
by 270 is USD 0.0903 per original pass. Dividing by 277 instead gives USD 0.0880
per reviewed pass. The measured provider charge of USD 16.07 excludes hardware.
The reference price is a way to compare token use. Different grading rules,
network settings, inference budgets and repeat counts still affect comparisons.
See the [three-run reference](https://claw-swe-bench.github.io/) for the other agents.

## Independent run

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

These are dated checks of the [20 December 2026 source](https://github.com/issahareb/Lukas_autonom/tree/f64586a0fe43f16967d3020f296cc1611d37f820),
separate from the model results above. [CI run 931](https://github.com/issahareb/Lukas_autonom/actions/runs/50562659695)
records the server, API and memory checks. The UI coverage was computed locally
with Node.js 24.22.3 on that revision. The offline README command does not run
these suites.

| Scope | Observation and limit |
|---|---|
| Server | 74.05% line and 81.47% function coverage. Of 240 measured files, 45 had no coverage. [Coverage driver](../../artifacts/api-server/scripts/abdeckung-server.mjs) |
| Dashboard | 267 tests in 41 files passed. 3,146 of 5,209 lines covered (60.39%). Run `npm run test:abdeckung -w @workspace/lukas-ui` after installing dependencies. |
| API routes | [Static comparison](../../artifacts/api-server/scripts/check-openapi.mjs) found documentation for all 141 detected method/path pairs. It does not check permissions or live payloads. |
| Memory | [Small retrieval set](../../artifacts/api-server/bench/gedaechtnis-eval-sql.mjs) with 20 current facts, 3 distractors and 4 superseded entries. Top-five hits for 18/18 queries, mean reciprocal rank 0.963. The earlier implementation also found the 10 held-out items. |
| Simulated year | [PostgreSQL fixture](../../artifacts/api-server/bench/gedaechtnis-langzeit-sql.mjs) with 2,958 notes. Top-five hits for 11/12 older facts. All 6 versioned updates suppressed superseded facts. The newest unmarked fact ranked first in 5/6 tests. Multi-note questions retrieved 10/12 required notes. |

**What happens when the information is missing?** In the small fixture all 4
unknown questions returned no memories. In the simulated year only 2/6 unknown
questions returned either an empty list or a first result outside the curated
facts. That second measure can count irrelevant noise as a success. Both tests
measure retrieval without embeddings. Neither checks the model's final answer
or demonstrates a year of operation.

Coverage records executed code. It gives no independent assurance of security,
reliability under load or customer benefit. See [local checks and requirements](../engineering/OFFLINE-REVIEW.md).
