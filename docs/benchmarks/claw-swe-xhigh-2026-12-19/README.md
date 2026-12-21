# L.U.K.A.S. on Claw-SWE-Bench with fixed xhigh

19 December 2026 · Self-reported single run · [350 task outcomes](results.csv) · [Offline arithmetic check](verify.py) · [Independent evaluation request](https://github.com/TokenRhythm/claw-swe-bench/issues/5)

**The original grader reports recorded 270 successes out of 350 (77.1%).** After separate evaluation of unchanged patches under repaired test conditions, the count was **277/350 (79.1%)**. Five further cases have supporting evidence outside that count. All three views use the same 350 tasks and one agent attempt per task. No leaderboard placement is claimed.

| Evidence counted | Verified Mini | Multilingual | Total | Rate |
|---|---:|---:|---:|---:|
| Original grader reports | 35/50 | 235/300 | 270/350 | 77.1% |
| Including technical re-evaluations of unchanged patches | 38/50 | 239/300 | 277/350 | 79.1% |
| Supplementary analysis including two parser discrepancies and three recovered patches | 38/50 | 244/300 | 282/350 | 80.6% |

The original run produced 347 reports and three empty patch files without reports. Those three count as zero in the first two rows. The last row is a separate interpretation. None of the original reports were edited. The task table records missing original reports as blank cells.

## Development environment and independent validation

I develop and maintain L.U.K.A.S. entirely from an iPhone 13 Pro Max. I have no laptop, desktop computer or server of my own. I use cloud environments and rented virtual servers for all builds, tests and benchmark runs.

Working this way makes it harder for me to monitor long runs, recover from interruptions and preserve every patch and test log. I lost the individual records from the earlier adaptive run when the rented server was deleted. For this fixed `xhigh` run, I saved checkpoints every five results and retained the original records, including the three empty patches. The [grading notes](#what-changed-after-grading) describe the specific technical failures I could verify.

As an independent developer with limited resources, I would greatly appreciate an [independent evaluation](https://github.com/TokenRhythm/claw-swe-bench/issues/5) of the tested adapter under the standard Claw-SWE-Bench protocol. A fresh run on separate infrastructure with per-task results would help establish how reproducible these scores are.

## Protocol

- [L.U.K.A.S. adapter at the tested commit](https://github.com/issahareb/Lukas_autonom/tree/c2a9ed513d899c1352addc60a2becd89e8883625/artifacts/api-server/bench/swe/claw) · [Current adapter on main](https://github.com/issahareb/Lukas_autonom/tree/main/artifacts/api-server/bench/swe/claw)
- [Claw-SWE-Bench at the tested commit](https://github.com/TokenRhythm/claw-swe-bench/tree/931b74f86bc3e087167672ddb63f85295025c251) · SWE-bench harness 4.1.0.
- DeepSeek V4.1 Flash via OpenRouter, model ID `deepseek/deepseek-v4.1-flash`. All 17,205 logged HTTP requests specified `xhigh` and returned HTTP 200. This verifies the request setting. Provider-internal reasoning is unobservable.
- One agent attempt per task, 300 rounds, 3,600 seconds per task. A single turn could involve multiple requests. All 350 attempts ended with the agent's `stop` status. This did not guarantee successful patch collection.
- Up to eight agents and five evaluators ran concurrently, with separate task containers and checkpoints every five results. The task containers had no network access. The evaluator setup was adjusted during the run to allow selected public package and test resources and to limit CPU visibility for some JVM builds. Those changes affect comparability. Wall time from the first agent start through the final batch was about 6 h 7 min.

| Task list | Distinct tasks | SHA-256 |
|---|---:|---|
| [verified_mini_50.txt](https://github.com/TokenRhythm/claw-swe-bench/blob/931b74f86bc3e087167672ddb63f85295025c251/config/verified_mini_50.txt) | 50 | `4fe0948cceaedfedc06075975e42540641cae4854a3d043507afd4b93d2f1970` |
| [multilingual_300_instances.txt](https://github.com/TokenRhythm/claw-swe-bench/blob/931b74f86bc3e087167672ddb63f85295025c251/config/multilingual_300_instances.txt) | 300 | `8fa3330706b6140895176754142f63b8564a2c99c2f58ff8c26dd43168be5320` |

## What changed after grading

There were 20 separate evaluation records for 16 tasks. Some technical failures recurred before tests could run. No additional inference was performed. For unchanged patches we used the last documented check, including failures, with no best-of selection.

| Cases | Extra evaluations | Outcome |
|---|---:|---|
| Sphinx 8269, 8475, 10435, 7985, 11510 | 5 | Once test resources were accessible, the first three passed. The other two remained unresolved. |
| Druid 13704, 15402, 16875 | 3 | All three passed after dependency access was restored. |
| Axios 5316 | 2 | Passed after supplying the missing test dependency `formdata-node@5.0.0` outside the checkout. This differs from the original image. |
| Lucene 11760, 12196 | 5 | Both grader reports remained unresolved. See the parser evidence below. |
| Jekyll 8761, 8771 | 2 | Required scenarios did not match the available fixtures. Neither task received credit. |
| Preact 2927, 4436 and Redis 9733 | 3 | Only the supplementary analysis counts these recoveries. |

**Two parser discrepancies.** Each Lucene run reported a successful Gradle build with 12 passed tests, no failures and no skips. A JVM warning split the status line for `testPhraseWithStopword` in 11760 and appeared next to the status for `testStopWordSearching` in 12196. A separate project-side check matched each required test name against the recorded output. The original grader missed one pass in each case.

**Three collection failures.** Git could not start during final patch collection. For Preact 2927 the last complete diff in the transcript was reproduced byte for byte against the base commit. For Preact 4436 and Redis 9733, the benchmark's patch collection was rerun on isolated copies of the final workspace snapshots. The recovered patches passed 64/64, 26/26 and 15/15 required tests respectively. These supplemental results do not replace the empty originals.

## Cost and comparison

[Cost per pass with the seven published references](../../benchmark-costs.md)

| Measurement | Previous adaptive run | Fixed xhigh |
|---|---:|---:|
| Fresh input tokens | 23,633,131 | 30,825,850 |
| Cached input tokens | 553,589,065 | 619,190,510 |
| Output tokens | 9,467,085 | 9,509,741 |
| Cache share of input | 95.9% | 95.26% |
| Recorded OpenRouter cost | USD 14.38 | USD 16.07 |
| Same reference-price formula | USD 21.77 | USD 24.37 |

The fixed-effort run used USD 16.067820744 in provider-reported model charges, excluding server costs. The rounded task estimates sum to USD 16.0686. The reference formula uses USD 0.30 per million fresh input tokens, USD 0.006 per million cached input tokens and USD 1.20 per million output tokens.

The [previous adaptive run](https://github.com/issahareb/Lukas_autonom/blob/c2a9ed513d899c1352addc60a2becd89e8883625/artifacts/api-server/bench/swe/claw/ergebnisse/lukas-v3-350-1.md) recorded 278/350 before and 289/350 after 16 agent retries following a credit interruption. Its USD 14.38 figure covers retained attempts only. Its individual artifacts were lost. The new reviewed result is 12 solves lower and the reported spend is USD 1.69 higher. These runs differ in effort, recovery rules and evaluation conditions. They cannot isolate the effect of xhigh.

## Checking the table

The verifier checks the entire table against the
[first published CSV](https://github.com/issahareb/Lukas_autonom/blob/de111daf6fd0b9306b7d55c0a3a9d79ffdd90066/docs/benchmarks/claw-swe-xhigh-2026-12-19/results.csv).
After converting CRLF to LF, its SHA-256 is
`7471defb94dd383ba0998e364f277d09a605edb2ae35ba27ccaa757e1f5a84e6`.
This catches changes to individual rows even if all totals stay the same.
It preserves the record of what was published. It cannot certify the original verdicts.
See the [independent review procedure](../README.md#independent-run).

Run `python3 -B verify.py` in this directory. The script checks task IDs, denominators, score changes, token totals and arithmetic offline. In [results.csv](results.csv), `initial`, `reviewed` and `technical` correspond to the three rows above. A 1 means solved and a 0 means unresolved. The evidence column distinguishes original, rechecked, parser and recovered cases. Token counts and rounded cost estimates come from the agent logs. The original patches, transcripts and test logs remain private. The public check cannot independently reproduce a test verdict.
