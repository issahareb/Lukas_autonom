# Cost per solved task on Claw-SWE-Bench

[All published measurements](benchmarks/README.md) · [350 task records](benchmarks/claw-swe-xhigh-2026-12-19/results.csv) · [Review decisions](benchmarks/claw-swe-xhigh-2026-12-19/README.md#what-changed-after-grading)

The fixed `xhigh` run on 19 December used **one agent attempt per task**.
The arrow shows how the score and cost per pass change when the same
patches receive technical review. The numerator stays constant. The
first grading is the primary result.

<!-- fixed-and-reference -->
| DeepSeek V4.1 Flash | Runs | Passes | Rate | USD per 350 | USD per pass |
|---|---:|---:|---:|---:|---:|
| L.U.K.A.S. | 1 | 270 → 277 | 77.1% → 79.1% | 24.37 | 0.0903 → 0.0880 |
| Hermes Agent | 3 | 286 | 81.7% | 36 | 0.1259 |
| OpenClaw | 3 | 279.3 | 79.8% | 50 | 0.1790 |
| nanobot | 3 | 278.7 | 79.6% | 78 | 0.2799 |
| DeepSeek Harness | 3 | 267.7 | 76.5% | 41 | 0.1532 |
| ZeroClaw | 3 | 266.3 | 76.1% | 99 | 0.3718 |
| Meta-Harness | 3 | 262.3 | 74.9% | 13 | 0.0496 |
| GenericAgent | 3 | 250.3 | 71.5% | 12 | 0.0479 |

The other rows use [Table 2 of the published comparison](https://github.com/claw-swe-bench/claw-swe-bench.github.io/blob/115f799d4a819b66beb61c63261911f64231310d/index.html#L1077-L1087).
They are means of three full runs. Dividing displayed mean cost by
displayed mean passes gives an approximate cost per pass. The original
run totals were rounded, so the last digits are for checking arithmetic
only. A single project run cannot establish a rank or a repeatable saving.
No matched per-task data or per-run variance for the seven references
is available in the summary table.

## What counts as a pass

The first evaluation produced 347 reports. All three collection failures
count as unsolved in the original 350. There were 20 technical checks
on 16 tasks. Seven more unchanged patches passed under repaired conditions.
Two parser discrepancies and three recovered patches remain outside both
counts above. Including those would give 282 passes. No additional model
calls were made for grading checks. Re-evaluation still used infrastructure.

## What counts as cost

This table uses the [benchmark rates](https://github.com/TokenRhythm/claw-swe-bench/blob/931b74f86bc3e087167672ddb63f85295025c251/metaharness/meta_harness.py#L104)
and [cache accounting](https://github.com/TokenRhythm/claw-swe-bench/blob/931b74f86bc3e087167672ddb63f85295025c251/metaharness/meta_harness.py#L372-L376).
The L.U.K.A.S. CSV already separates fresh and cached input. Do not
subtract the cached count again. Include output and every recorded task,
including misses. In legacy exports, `input` is fresh and `cacheRead` is
cached. For example, 2,326,870 prompt tokens including 2,226,176 cached
tokens yield 100,694 fresh tokens.

```text
USD = (fresh input × 0.30 + cached input × 0.006 + output × 1.20) / 1,000,000
    = (30,825,850 × 0.30 + 619,190,510 × 0.006 + 9,509,741 × 1.20) / 1,000,000
    = 24.37458726
```

OpenRouter reported **USD 16.067820744** for the same model traffic.
The rounded estimates in the task CSV sum to USD 16.0686. Neither number
includes machines, storage, human time or a monetary value for an
unresolved task. The project cannot verify competitors' invoices.

## Earlier adaptive run

The [December 16 report](../artifacts/api-server/bench/swe/claw/results/lukas-v3-350-1.md)
survives only in aggregate. The primary count was 278/350. An interruption
affected 18 tasks. Two already had solutions. Retrying the other 16
added 11 passes for a retained result of 289/350. Of 350 tasks, 349 were
graded and one timeout counted as unsolved. Effort was adaptive, unlike
the fixed setting above. That run does not support a full-cost estimate.

The surviving totals are 23,633,131 fresh input, 553,589,065 cached input
and 9,467,085 output tokens. The same calculation gives **USD 21.77197569**
or **USD 0.0753** per retained pass. Discarded attempts are missing.
OpenRouter charges for retained attempts were USD 14.38. The key's
USD 17.48 daily spend also included another pilot and short tests.

| Earlier work | Passes | Reference USD | Reported USD |
|---|---:|---:|---:|
| [First Python pilot](../artifacts/api-server/bench/swe/claw/results/lukas-ds-mini50-1.md) | 38/50 | 13.47 | Unknown |
| [Second Python pilot](../artifacts/api-server/bench/swe/claw/results/lukas-v2-mini50-1.md) | 38/50 | 3.75 | 2.81 |
| Adaptive Python split | 43/50 | 3.38 | 2.28 |
| Adaptive multilingual split | 246/300 | 18.40 | 12.10 |

Calculate totals before rounding. The last two rows belong to one run.
The two earlier Python pilots do not contribute to its score. Their
[original task table](../artifacts/api-server/bench/swe/claw/results/lukas-ds-mini50-1.md)
and [follow-up table](../artifacts/api-server/bench/swe/claw/results/lukas-v2-mini50-1.md)
show two gains and two losses despite equal pass counts.

| Recorded tokens | Fresh input | Cached input | Output |
|---|---:|---:|---:|
| First Python pilot | 3,478,955 | 102,518,020 | 9,844,291 |
| Second Python pilot | 3,411,641 | 127,594,303 | 1,632,423 |
| Adaptive Python split, by subtraction | 3,561,426 | 88,645,314 | 1,479,334 |
| Adaptive multilingual split | 20,071,705 | 464,943,751 | 7,987,751 |

The second pilot returned `reasoning_details` on later turns. It also
changed the time reminders and other code. Fewer output tokens account for
most of the price change. Their reduction cannot be attributed to one
code change from these runs. The agent workspace had no network access.
External dependency access during grading is a separate condition.

A [three-task check](../artifacts/api-server/bench/swe/claw/results/lukas-reasoning-probe2.md)
and [ten-task smoke test](../artifacts/api-server/bench/swe/claw/results/lukas-mini10-1.md)
covered selected tasks under different conditions. Never add their scores
or charges to either full run.

## Check the numbers without an API key

Run `python3 scripts/check_docs.py` at the repository root. This verifies
the task file and the included [seven reference rows](benchmarks/claw-swe-xhigh-2026-12-19/reference-table-2.csv)
and recalculates the cost table. The checked-in reference is a transcription
of an external publication. To compare it to its original source, save
the [pinned HTML](https://raw.githubusercontent.com/claw-swe-bench/claw-swe-bench.github.io/115f799d4a819b66beb61c63261911f64231310d/index.html)
unchanged. Then use the local file.

```sh
python3 scripts/check_docs.py --reference-page /path/to/index.html
```

The optional check verifies the file digest and reads only the JSON data
element. No scripts from the page run. Neither check repeats model inference
or validates a test verdict independently.
