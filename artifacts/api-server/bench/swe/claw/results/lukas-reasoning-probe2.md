# Claw-SWE-Bench · L.U.K.A.S. (run `lukas-denkweg-probe2`)

3 tasks from `denkweg-probe.txt`. The agent workspace was offline. The SWE-bench evaluator had Internet access.

**3/3 solved (100.0%).** [Recorded charges](lukas-reasoning-probe2.json) sum to USD 0.0533. This small, selected probe is excluded from all larger runs.

Tokens: 115,336 fresh input, 1,233,252 from cache (91.4% cache share), 43,357 output · mean 107 s per instance

| Instance | Results | Rounds | Time | Patch | Uncached input | Cache | Output |
|---|---|--:|--:|--:|--:|--:|--:|
| django__django-11815 | ✅ | 21 | 55s | 775 B | 15190 | 151908 | 6303 |
| sphinx-doc__sphinx-10323 | ✅ | 36 | 112s | 2371 B | 51024 | 447488 | 12314 |
| sphinx-doc__sphinx-10435 | ✅ | 28 | 153s | 566 B | 49122 | 633856 | 24740 |

## Published DeepSeek V4.1 Flash references

| System | Resolved (pass@1) | Cache hit rate |
|---|--:|--:|
| Hermes Agent | 81.7% | 96.9% |
| OpenClaw | 79.8% | 97.3% |
| nanobot | 79.6% | 84.2% |
| DeepSeek Harness | 76.5% | 96.3% |
| ZeroClaw | 76.1% | 95.3% |
| Meta-Harness | 74.9% | 86.6% |
| GenericAgent | 71.5% | 88.1% |

[Table 2](../../../../../../docs/benchmark-costs.md) averages three runs over all 350 tasks in eight languages. The public table has no Python-only breakdown. This small, single run cannot establish a rank.
