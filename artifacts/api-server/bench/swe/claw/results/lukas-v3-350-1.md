# Claw-SWE-Bench · L.U.K.A.S. v3, all 350 tasks

> [Later fixed-effort run with task records](../../../../../../docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md) · 270/350 initially and 277/350 after regrading unchanged patches. This earlier adaptive run used a different protocol.

**278/350 (79.4%) before retries. 289/350 (82.6%) after 16 agent retries.**
These are two counts of the same adaptive run on 16 December 2026.
The project used the Claw-SWE-Bench harness with DeepSeek V4.1 Flash via
OpenRouter. Only aggregate results survive. This run cannot be independently
regraded from this repository.

## Retained results

| Part | Run | Solved | Solve rate |
|---|---|--:|--:|
| `verified_mini_50` (Python) | `lukas-v3-mini50-1` | 43 / 50 | 86.0% |
| Multilingual (Java, Go, Rust, JS/TS, C/C++, Ruby, PHP) | `lukas-v3-ml300-1` | 246 / 300 | 82.0% |
| **All 350** | `lukas-v3-350-1` | **289 / 350** | **82.6%** |

349 of the 350 tasks received a grade. `valkey-io__valkey-928` reached the time limit with an empty patch and counts as unresolved.

## Tokens and costs

| Run | Uncached input | From cache | Output | Cache hit rate | Leaderboard pricing | OpenRouter bill | Mean time per task |
|---|--:|--:|--:|--:|--:|--:|--:|
| Mini50 | 3.56 million | 88.6 million | 1.48 million | 96.1% | 3.38 $ | 2.28 $ | — |
| ML300 | 20,071,705 | 464,943,751 | 7,987,751 | 95.9% | 18.40 $ | 12.10 $ | 277 s |
| **350** | **23,633,131** | **553,589,065** | **9,467,085** | **95.9%** | **21.77 $** | **14.38 $** | 271 s |

The [common reference price](../../../../../../docs/benchmark-costs.md) is
`(fresh_input × 0.30 + cached_input × 0.006 + output × 1.20) / 1,000,000` USD.
Both columns cover only retained attempts. The full cost of all attempts is unknown.

The key used up a total of $17.48 that day, including the v2 run over 50 tasks, the discarded first attempts of the repeated tasks and short tests.

## Published references with different effort and retry rules

| System | Solved | Cost 350 (Formula) | Per problem solved |
|---|--:|--:|--:|
| L.U.K.A.S. v3 (1 run after retries) | **82.6%** | **21.77 $** | **0.075 $** |
| Hermes Agent | 81.7% | 36 $ | 0.126 $ |
| OpenClaw | 79.8% | 50 $ | 0.179 $ |
| nanobot | 79.6% | 78 $ | 0.280 $ |
| DeepSeek Harness | 76.5% | 41 $ | 0.153 $ |
| ZeroClaw | 76.1% | 99 $ | 0.372 $ |
| Meta-Harness | 74.9% | 13 $ | 0.050 $ |
| GenericAgent | 71.5% | 12 $ | 0.048 $ |

The other rows average three runs at fixed `reasoning_effort: xhigh`.
L.U.K.A.S. used provider defaults and increased reasoning effort after
repeated failures. Both the effort setting and discarded attempts can affect
the apparent cost difference. This is a self-reported run. The available
aggregates do not support an uncertainty interval or a rank.

## Credit interruption

From about 14:03 UTC OpenRouter returned HTTP 402 because the account
balance was exhausted. The per-key limit was not the cause. The operator
recorded 18 interrupted tasks. Two had already supplied passing patches.
The other 16 were attempted once more after adding credit. The table maps
the original shorthand to task IDs from the public 350-task roster.

| First attempt | IDs | Retained result |
|---|---|---|
| No report | tokio-4384, coreutils-6731, valkey-1499, valkey-1842, valkey-790, vuejs/core-11589, vuejs/core-11739, vuejs/core-11870, vuejs/core-11915 | 9 passes on retry |
| No report | coreutils-6377, vuejs/core-11899 | 2 unsuccessful patches on retry |
| No report | valkey-928 | Timeout with empty patch on retry |
| Interrupted, recorded as `patch_collected` | axum-1730, tokio-6551 | 2 passes on retry |
| Interrupted, recorded as `patch_collected` | coreutils-6575, coreutils-6690 | 2 misses on retry |
| Interrupted after a successful patch | axum-1119, coreutils-6682 | 2 passes retained without retries |

The 11 additional passes took the count from 278 to 289. The score and
cost use the second attempt for those 16 retried tasks. This differs
from the [19 December fixed run](../../../../../../docs/benchmarks/claw-swe-xhigh-2026-12-19/README.md),
where the agent did not run again during regrading.

## Evidence limit

When the rented server was deleted, its patches, transcripts and individual
`report.json` files were lost. The counts above come from the evaluation
script's final summaries. A fresh run using the [adapter](../README.md)
would produce new evidence and cannot recover the missing files.
