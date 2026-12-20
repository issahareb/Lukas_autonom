# PawBench – Pre-registration, 15.12.2026

[Referenzstand](https://github.com/agentscope-ai/PawBench/tree/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f) · [Einreichungen](https://github.com/agentscope-ai/PawBench/tree/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f/submissions) · [Auswertung](https://github.com/agentscope-ai/PawBench/blob/0f794a8bb6c27aa9ee4091b2691fa30e4ed9cc8f/pawbench/grader.py)

The pawbench-4models-opusjudge-20260529 run contains 27 submissions for nine models. The three submissions with qwen3.7-max report each 150/150, zero missing tasks and zero errors. Hermes 72.29, OpenClaw 72.50 and QwenPaw 77.65 points out of 100. The README names Claude Opus 4.6 as the judge. provider route, concrete versions of the agents, system prompts, repetitions and costs are not yet sufficiently occupied for an identical follow-up. The aggregate values were read from Git, no independent re-evaluation of the answers.

150 tasks, 129 of which are closed, 21 open, 15 automatically, 15 judged, and 120 hybrid. Hybrid combines task weights. If the automatic partial score is less than 0.75, the judge's share may be omitted, except for certain API errors. Use the official grader in the separate test container.

## Reproduction and separation

With Python 3 and PyYAML from the project strain, separate official git checkout in PAWBENCH.

```sh
python3 -B artifacts/api-server/bench/paw/comparison.py "$PAWBENCH"
python3 -B artifacts/api-server/bench/paw/manifest.py "$PAWBENCH" | sha256sum
```

Twice the same SHA-256 `0d92b4d257d91fc826f9898eec24ea99416fff4055c42b8db477e9ed167f2917`. The selection remained the same with the reverse order of input. For all 150 files, the four-digit file prefix differs from the beginning of the internal task ID. Keep both keys separate. The selection uses only metadata and file hashes. The agent does not receive a checkout, checking rules and a manifest.

- Previous development according to file prefixes T033 and T054. Historical local preliminary tests 0.167 and 0 with Qwen3-0.6B, text file tool only. T033 was also broached during metadata checking. causes for the partial values are unexplained without complete trace.
- Pilot T008, T015, T031, T040, T066, T080, T089, T104, T111, T118, T130, T137, T142, T143, T146. L1/L2/L3 each 1/3/11, geschlossen/offen 13/2, hybrid/automatisch/Richter 12/2/1. The selection still favors less represented groups within the odds, with SHA-256 as tie-breaker.
- 133 tasks reserved for independent validation, where only metadata and hashes have been processed, and previous insight from other developers cannot be excluded.

## Decision on running and costs

The manifest is executable, the full adapter is missing. pilot.py is only designed for two previously tested files, starts a fresh QA database for each task and performs automatic checks in the separate rootless container. In no case extend to any tasks. Separate throwaway environments are required for agents, tools and judges, separate memory and database per task, limited network destinations, no real customer accounts, an external budget meter and nuclear checkpoints per revision, configuration and task hash. Reconcile unclear external effects after termination before attempting again. The 133 reserved tasks must not influence any optimization before the freeze.

The sum of the configured task time limits is 8820 seconds in the pilot and 92460 seconds in total, serially 2 h 27 min and 25 h 41 min. Set-up time, evaluation and repetitions are added. Compare CPU, RSS, I/O and Rate Limits in single and two runs before parallel operation.

For example, for assumptions of 50000 input and 5000 output tokens cumulative per agent task, and 10000 and 1000 per judge case, for 15 agent runs and 13 judge cases, approximately USD 1.44 plus USD 0.98. Base per million tokens 1.475/4.425 and 5/25 USD. Provider-dependent pricing, add-on tools, cache, repetitions and server hours may change the amount. Hetzner hourly rate is unknown. Maximum enforceable financial risk is missing, hence no start. [Agentenpreis](https://openrouter.ai/qwen/qwen3.7-max) · [Richterpreis](https://platform.claude.com/docs/en/about-claude/pricing)

## Technical points of comparison

- Hermes documents lockable skills and separates permanent factual knowledge from processes loaded as needed. For L.U.K.A.S., blocks, versions and reversals of learned procedures are relevant. [Hermes Skills](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/skills.md)
- OpenClaw shows actual tools available per session. L.U.K.A.S. should make the effective permissions visible, including current source shares. [OpenClaw](https://docs.openclaw.ai/slash-commands)
- QwenPaw documents schedules and agent-specific import. L.U.K.A.S. requires proven origin and controlled approval of adopted content. [QwenPaw](https://github.com/agentscope-ai/QwenPaw/blob/main/website/public/docs/console.en.md)

No comparison run of your own and no proof of a performance advantage. WildClawBench is open as an additional test. Duplicates are checked in advance due to overlaps in the collection of tasks.

## Entry check and isolation from 16.12.2026

The official loader read all 150 tasks from the Git archive. 1049 of the 1067 expected files were available. 18 were missing from T077, T079, T082, T083, T087, T088, T090, T091, T092, T096, T099, T101, T102, T103 and T104. T104 remains in the pilot. The inputs were processed technically without evaluating agent optimization solutions, and before comparing, the origin of the missing files must be clarified, and skipping would change the conditions.

The separate grader uses the version-bound base image and fixed package versions in Grader. Dockerfile. The automatic checks of T033 and T054 provided one or six criteria for empty progression and empty workspace. No agent performance measured. The runtime environment enforces 1 CPU, 1 GiB RAM, 64 processes, 384 MiB temporary memory and a time limit. No host mounts or network sharing. The automatic part uses the internal interface of the fixed revision. Judge and combined rating were not started. The default judge in grader.py differs from the published comparison configuration.

For the time planning of a worker and accepted 50 Percentage of task time limits, each 30 seconds of set-up; and 60 Seconds per judge case result 4410 + 450 + 780 = 5640 seconds or 94 If the task time limits are fully exhausted and the additional times are equal, it would be 167.5 Minutes. No limit on repetition. In the case of the use assumed above, it would be total 2.413125 USD before server costs. Currently, the paid path is locked. Throughput, actual tariff, individual quotas and costs per success remain unmeasured.


## Technical development run with real local inference

[Messdaten](../../artifacts/api-server/bench/paw/results/development-2026-12-16.json) · [Reproduktion](../../artifacts/api-server/bench/paw/README.md) · Runtime d15cda7

The official deployment from the fixed archive generated a private workspace for 135 complete tasks each. 714 files and all associated prompts were reviewed after writing. The 335 files of the 15 incomplete tasks are only included in the inventory, and no automatic derivation of the solvency from this input check.

| Developmental case | Automatic evaluation | Rounds | Tools / Errors | Input / output in tokens | Agent / total in seconds |
| --- | --- | --- | --- | --- | --- |
| T033 | 1.0 | 2 | 3 / 2 | 1404 / 384 | 6.587 / 13.021 |
| T054 | 0 of 6 criteria | 2 | 1 / 0 | 965 / 122 | 2.753 / 8.837 |

Local inference with Qwen3-0.6B Q8_0, llama.cpp b13344, 8192 context, eight threads, seed 42, temperature 0, reasoning off. Separate databases and model processes. No paid calls. The time per task includes start and evaluation, the joint initialization is missing. The systemd unit reported 1.2 GiB top occupancy without separate Docker testers. No extrapolation to the official pilot.

In T033, listing and reading failed before successfully writing a JSON file. The original status was 0.167. The test conditions changed, among other things, in tool offering, prompt and event format. No causal assignment. T054 produced a 117-byte file without a date block. File writing and correct file content are separate success criteria. Both development tasks were viewed.

The first attempt failed after the inference due to the lack of Docker context configuration in the background service, after which the automatic evaluation ran in three local runs with matching individual values. Since 31ce59d, an atomic test point has separated inference and evaluation, testing re-evaluation without model, blocking against parallel execution, skipping complete tasks and rejecting modified artifacts. No proof-proof signature against manipulation by the local user. Host processes are intended for controlled local tools. Isolated execution environments remain necessary for foreign code.

## Development run 648a3c1 with format checking

[Vergleichsdaten](../../artifacts/api-server/bench/paw/results/validation-development-648a3c1.json) · [Earlier measurement](../../artifacts/api-server/bench/paw/results/development-2026-12-16.json)

The same local model status, context, seed and task set, the differences affecting multiple changes to runtime and tools, therefore no isolated causal claim, and agents were not given any evaluation logic, task-specific clues or sample solutions. These are reused development cases, and re-isolated assessment without further inference yielded consistent results.

| Case | Automatic evaluation | Enter + Output before | Input + output now | Model rounds | Files now | Total time |
| --- | --- | --- | --- | --- | --- | --- |
| T033 | 1.0 | 1404 + 384 | 1404 + 384 | 2 | 1 | 13.056 s |
| T054 | 0 of 6 | 965 + 122 | 2507 + 307 | 4 | 0 | 13.973 s |

T033 again had two unsuccessful read attempts, T054 generated the same erroneous data three times, the first call reported the format problem, and the other two were stopped before another format check based on the already rejected input. A modified file would have accepted the tool if it met the tests, the invalid file did not reach the output, the number of rounds of models and the consumption increased, no improvement in the solution rate. Further experiments should measure the self-correction on new, separate tasks.

The common core checks small text files in file-validation.ts. The file system tool of the local adapter is currently integrated. JSON, JSONL/NDJSON, XML, SVG, CSV, TSV and part of [iCalendar under RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html#section-3.4) were tested. Structural check only. The correctness of dates, numbers, addressees or table contents does not follow. An isolated test showed before the change that invalid JSON replaced valid data. Now the last valid version is preserved.

## Repeated failed tests in stand 487f542

[Messdaten](../../artifacts/api-server/bench/paw/results/retries-development-487f542.json) and [vorheriger Lauf](../../artifacts/api-server/bench/paw/results/validation-development-648a3c1.json). The stored running parameters including the tester, model and program identifiers are identical except for the Git tree. One local development run, no statement about the independent pilot.

| Case | Round before / now | Input + output now | Time including set-up and testing | Rating before / now |
| --- | --- | --- | --- | --- |
| T033 | 2 / 2 | 1404 + 384 | 12.881 s | 1.0 / 1.0 |
| T054 | 4 / 3 | 1727 + 175 | 10.777 s | 0 of 6 / 0 of 6 |

With T054, the model did not submit a third tool application after two invalid write attempts, the consumption dropped from 2814 to 1902 tokens, no valid file generated, and a successful independent correction is not proven for this case. The block against a third call and the acceptance of changed parameters were tested separately via controlled model responses, and the independent re-evaluation of the stored outputs yielded the same values.

## File tools and restart on 16.12.2026

[Measurements for all five variants](../../artifacts/api-server/bench/paw/results/files-development-970c670.json)Ten self-created development cases each with identical tasks, local model, separate PostgreSQL and common agent core. One run per variant. No independent validation and no extrapolation to PawBench. From a81de15 onwards, more stringent tests are applied to copies, double JSON keys and blank JSONL lines. The table values for T033 and T054 are derived from separate runs with the isolated automatic tester.

| Commitment | Files correct | Calls/errors | Tokens | T033 | T054 |
|---|---:|---:|---:|---:|---:|
| f15c2be | 3/10 | 17 / 8 | 11820 | – | – |
| 7b59f24 | 3/10 | 15 / 4 | 16140 | – | – |
| a81de15 | 4/10 | 11 / 0 | 13838 | 0.667 | 0/6 |
| 31e8fb1 | 3/10 | 11 / 2 | 11252 | 0.333 | 0/6 |
| 970c670 | 4/10 | 14 / 4 | 11548 | 1.0 | 0/6 |

The four most recent successes were text, unicode, number array and byte-accurate copy. Object, table, JSONL and modification of a JSON file had incorrect content. The table with an embedded comma and the sum task lacked output. The number of tool errors alone is not a success criterion, and parallel runs and different loads exclude reliable time comparisons.

The tool selection of the local adapter offers the copying tool with recognizable copying intent and structured output for CSV, TSV, JSONL and NDJSON. With JSON, the normal write path remains active because the additional schema influenced the data type of the output. Selection by text pattern can overlook intentions, but this integration is limited to the adapter, and format checking and serialization are at the common core.

Reproduction from project root with local runtime variables from the adapter. Use separate private output directory outside the project per Git tree.

```bash
p=artifacts/api-server/bench/paw
node_modules/.bin/tsx "$p/workspace.test.ts"
python3 -B -m unittest discover -s "$p" -p 'test_*.py'
"$p/run-local.sh" . "$HOME/lukas-qa/files-$(git rev-parse --short HEAD)" files
python3 -B "$p/audit_inputs.py" "$PAW_REPO"
```

The input audit reports exit code 1 if files are missing. In the entire Git tree 0f794a8, there is no identical base name for any of the 18 missing inputs if capitalized ignored. 13 log files, 2 JSON files, 1 CSV file and 2 more are missing. No substitution. The re-run via prepare.py scanned 150 tasks and confirmed 135 complete working directories, and at the second launch, all 150 checkpoints were reused, including the documented locks.

After the atomic exchange, the checkpoint routine also synchronizes the directory, and the previous status was readable with controlled errors in the synchronization of the file and renaming. The local run 970c670 consisted of lock checking, reassessing stored artifacts and detecting subsequent file changes.

## Export of dataset and input verification

[Messdaten](../../artifacts/api-server/bench/paw/results/records-development-91f897a.json). Die Dateisuite mit 91f897a nutzte dieselben zehn Aufgaben, dieselbe Prüfung und dieselben protokollierten Laufzeitkomponenten wie 970c670. Nur der Fall mit einem Komma innerhalb eines CSV-Feldes wechselte von fehlender Ausgabe zu bestanden. Das Modell übergab eine Liste von Objekten. Der Export übernimmt die Spaltenreihenfolge des ersten Objekts, prüft alle weiteren Schlüsselmengen und maskiert Trennzeichen. Zusätzliche oder fehlende Felder stoppen den Schreibvorgang. 5 von 10 bestanden, 14 Aufrufe, 3 Werkzeugfehler, 11516 Tokens. Die Summenaufgabe blieb ohne Datei. Objekt, Tabelle, JSONL und JSON-Änderung enthielten falsche Werte. Die Aufgaben wurden zur Entwicklung verwendet. Eine Übertragung auf unbekannte Aufgaben ist unbewiesen.

After the joint JSON check with ff08a94, the two known PawBench development cases were re-run. T033 reached 1.0 despite two failed tool calls. T054 remained at 0 out of 6 without a valid calendar file. The tens suite was measured at 91f897a. No official comparisons were derived.
