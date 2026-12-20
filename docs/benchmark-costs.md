# Claw-SWE-Bench: costs according to the formula of the ranking

On 16 December 2026, 349 out of 350 tasks were assessed, and a timeout counts as unresolved. 278/350 (79.4%) solved after 16 repetitions 289/350 (82.6%). Only sums are received. Patches, transcripts and individual judgments were lost with the rental server. [`lukas-v3-350-1.md`](../artifacts/api-server/bench/swe/claw/results/lukas-v3-350-1.md).

## How the ranking costs

The published costs are **not billings**.The benchmark code (`metaharness/meta_harness.py`) multiplies the counted tokens by a fixed tariff, the official DeepSeek peak time tariff for DeepSeek V4.1 flash:

| Token type | $ per million tokens |
|---|--:|
| Entrance without cache | 0.30 |
| Entrance from the cache | 0.006 |
| Issuance (including Think Tokens) | 1.20 |

```
cost = (uncached_input × 0.30 + cache × 0.006 + output × 1.20) / 1,000,000
```

All agents reached the model via `openrouter.ai` (only allowed host in the benchmark), and what they actually paid there is not in the rankings. Lukas' actual OpenRouter costs are therefore **not directly comparable**. The same formula is comparable to the same token numbers.

In Lukas' `result.json`, `input` is already the fresh input, `cacheRead` is counted separately. Checked at one instance: sum of prompts 2,326,870, minus cache 2,226,176, gives exactly the reported `input` of 100,694.

## Lukas according to this formula

| Run | Tasks | Solved | Uncached input | Cache | Output | Leaderboard pricing | OpenRouter bill |
|---|--:|--:|--:|--:|--:|--:|--:|
| v1, `verified_mini_50` | 50 | 38 | 3.48 million | 102.5 million | 9.84 million | 13.47 $ | — |
| v2, `verified_mini_50` | 50 | 38 | 3.41 million | 127.6 million | 1.63 million | 3.75 $ | 2.81 $ |
| v3, `verified_mini_50` | 50 | **43** | 3.56 million | 88.6 million | 1.48 million | **3.38 $** | 2.28 $ |
| v3, Multilingual | 300 | **246** | 20.07 million | 464.9 million | 7.99 million | 18.40 $ | 12.10 $ |
| **v3, all 350** | **350** | **289 (82.6%)** | 23.63 million | 553.6 million | 9.47 million | **21.77 $** | **14.38 $** |

All 350 Tasks cost according to the formula of the ranking**21.77 $** (off-time tariff: about 10.90 $; actually via OpenRouter: 14.38 $. Per task, that's 0.062 $, of which 52% output, 33% fresh input and 15% cache reading. The cache portion at the input is at 95.9%.

On the solution rate, the ranking lists Hermes 81.7% and OpenClaw 79.8%, respectively, as a mean of 3 runs over all 350 tasks. Lukas's both results come from the same adaptive run. No rank can be derived from this.

**Repeated tasks:** From about 14:03 UTC, the OpenRouter account was empty (402 “Insufficient credits”), 18 tasks broke off. 16 of them were repeated once after recharging (12 without report, 4 aborted mid-runs that the framework had incorrectly entered as completed). 2 aborted but still solved tasks retained their first result. The cost and outcome of the second attempt counted for the repeated tasks, before catching up were 278 out of 350, and the key used up $17.48 that day (including v2 run, discarded first attempts and short tests).

## Classification against the ranking

Cost for all 350 tasks, as published in the ranking (accepted there, not counted by us):

| Agent | Costs of 350 | Per task |
|---|--:|--:|
| ZeroClaw | 99 $ | 0.283 $ |
| nanobottom | 78 $ | 0.223 $ |
| OpenClaw | 50 $ | 0.143 $ |
| DeepSeek Harness | 41 $ | 0.117 $ |
| Hermes | 36 $ | 0.103 $ |
| **Lukas v3** | **21.77 $** | **0.062 $** |
| Meta-Harness | 13 $ | 0.037 $ |
| GenericAgent | 12 $ | 0.034 $ |

The uniform price formula makes the recorded token quantities comparable. The different depth of thought and the exclusion of discarded attempts prevent a reliable statement on the savings of the agent.

## What the numbers explain – and what not

- **The big jump was v1 → v2.** Since v2 Lukas gives the model's thinking path (in German)`reasoning_details`The model does not have to rethink every round. The output dropped from 9.84 to 1.63 million tokens, the cost according to the formula from 13.47 $ to 3.75 $. From v2 to v3, the rate increased from 38 to 43 from 50, at even slightly lower costs (three general rules of work for code tasks, see `bench/swe/`).
- **Depth of thought:** The agents in the rankings ran with `reasoning_effort xhigh`. Lukas does not send a fixed depth of thought (the provider uses its default setting) and only raises it if a round fails repeatedly. This is part of Lukas's way of working, but it's a **deviation from the protocol**. So part of the cost advantage can come from the lower level of thinking. A run with a fixed level `xhigh` would clarify that.
- **Strenger on the net:** Lukas' working container had no net at all, the agents of the ranking were allowed to reach `openrouter.ai`.
- ** Same:** same model (DeepSeek V4.1 flash), same instances, same official SWE bench harness for evaluation, one attempt per task.
- **Not official:** These runs were performed by the operator himself; they are not in the rankings.
- Character or token counts are not billing. The formula is that of the rankings so that the comparison is fair; billing amounts are separate.
