# Claw-SWE-Bench: Lukas v3, all 350 tasks

Run on December 16, 2026 with the official Harness, model DeepSeek V4.1 flash via OpenRouter (as in the ranking), one run (pass@1).

## Results

| Part | Run | Solved | Solve rate |
|---|---|--:|--:|
| `verified_mini_50` (Python) | `lukas-v3-mini50-1` | 43 / 50 | 86.0% |
| Multilingual (Java, Go, Rust, JS/TS, C/C++, Ruby, PHP) | `lukas-v3-ml300-1` | 246 / 300 | 82.0% |
| **All 350** | `lukas-v3-350-1` | **289 / 350** | **82.6%** |

349 out of 350 tasks were evaluated: `valkey-io__valkey-928` ended at the time limit with an empty patch and counts as unresolved.

## Tokens and costs

| Run | Uncached input | From cache | Output | Cache hit rate | Leaderboard pricing | OpenRouter bill | Mean time per task |
|---|--:|--:|--:|--:|--:|--:|--:|
| Mini50 | 3.56 million | 88.6 million | 1.48 million | 96.1% | 3.38 $ | 2.28 $ | — |
| ML300 | 20,071,705 | 464,943,751 | 7,987,751 | 95.9% | 18.40 $ | 12.10 $ | 277 s |
| **350** | **23,633,131** | **553,589,065** | **9,467,085** | **95.9%** | **21.77 $** | **14.38 $** | 271 s |

Leaderboard pricing (fixed DeepSeek list price, not the invoice): `(eingang_frisch × 0.30 + cache × 0.006 + ausgabe × 1.20) / 1,000,000` in $. Derivation and classification: [`docs/benchmark-costs.md`](../../../../../../docs/benchmark-costs.md).

The key used up a total of $17.48 that day, including the v2 run over 50 tasks, the discarded first attempts of the repeated tasks and short tests.

## Comparison with the ranking (same model)

| System | Solved | Cost 350 (Formula) | Per problem solved |
|---|--:|--:|--:|
| **Lukas v3** (1 run) | **82.6%** | **21.77 $** | **0.075 $** |
| Hermes agent | 81.7% | 36 $ | 0.126 $ |
| OpenClaw | 79.8% | 50 $ | 0.179 $ |
| nanobottom | 79.6% | 78 $ | 0.280 $ |
| DeepSeek Harness | 76.5% | 41 $ | 0.153 $ |
| ZeroClaw | 76.1% | 99 $ | 0.372 $ |
| Meta-Harness | 74.9% | 13 $ | 0.050 $ |
| GenericAgent | 71.5% | 12 $ | 0.048 $ |

The ranking values are averages from 3 runs, as adopted as published.

**Cardens for:**

- A run of over 350 tasks varies by about ±2 percentage points.
- The agents in the rankings ran on a fixed `reasoning_effort: xhigh`. Lukas uses the model's default setting and only increases the depth of thought after failures. This deviates from the protocol and explains part of the cost advantage.
- No official entry.

## Repeat after empty OpenRouter account

Starting at about 14:03 UTC, OpenRouter delivered 402 “Insufficient credits” for all calls: The account balance was empty, the key limit was not reached. 18 tasks broke off (in German)`model_error`After recharging, 16 of them were repeated once, and this is the rule for infrastructure breakdown: Repeated is never a task that Lukas himself failed to do.

| Group | Tasks | Result in the second experiment |
|---|---|---|
| A: Break off in round 0, no report (12) | tokio-4384, coreutils-6731, valkey-1499, valKey-1842, valKEY-790, vuejs/core-11589, -11739, -11870, -11915 | Solved (9) |
| | coreutils-6377, vuejs/core-11899 | Patch given off, not solved |
| | valkey-928 | Time limit, empty patch, not solved |
| B: Abort in the middle of the run, entered as `patch_collected` by the framework (4) | axum-1730, tokyo-6551 | Solved |
| | coreutils-6575, coreutilS-6690 | Not yet separated |
| C: aborted, but still released (2) | axum-1119, coreutils-6682 | not repeated, first result remains |

The results and costs of the second attempt count for the repeated tasks, with 278 out of 350 (79.4%) before catching up.

## What is no longer

The benchmark has run on a rented server, which was then deleted, and with it the reports per task are gone, so patches, transcripts and `report.json` of the evaluation. The numbers above are from the summaries that the evaluation script has output at the end of the run, so the run is only verifiable in the sum, and a new run with the adapter in `bench/swe/` would generate the individual reports again.
