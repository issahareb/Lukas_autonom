# Claw-SWE-Bench - Lukas (Run `lukas-denkweg-probe2` )

Instances: 3 from `denkweg-probe.txt` · official SWE-bench-Harness · Lukas' working container without network, evaluation container with Internet

**Resolved: 3 / 3 (100.0%)** · evaluated: 3

Tokens: 115,336 input fresh, 1,233,252 from cache (91.4% cache share), 43,357 output · Ø 107 s per instance

| Instance | Results | Rounds | Time | Patch | Uncached input | Cache | Output |
|---|---|--:|--:|--:|--:|--:|--:|
| django__django -11815 | ✅ | 21 | 55s | 775 B | 15190 | 151908 | 6303 |
| sphinx-doc__sphinx -10323 | ✅ | 36 | 112s | 2371 B | 51024 | 447488 | 12314 |
| sphinx-doc__sphinx - 10435 | ✅ | 28 | 153s | 566 B | 49122 | 633856 | 24740 |

## For comparison: Ranking with DeepSeek V4.1 Flash

| System | Resolved (pass@1) | Cache hit rate |
|---|--:|--:|
| Hermes agent | 81.7% | 96.9% |
| OpenClaw | 79.8% | 97.3% |
| nanobottom | 79.6% | 84.2% |
| DeepSeek Harness | 76.5% | 96.3% |
| ZeroClaw | 76.1% | 95.3% |
| Meta-Harness | 74.9% | 86.6% |
| GenericAgent | 71.5% | 88.1% |

Note: The ranking values are averages from 3 runs over all 350 instances (50 Verified Mini in Python + 300 Multilingual in Java, Go, Rust, JS/TS, C/C++, Ruby, PHP. Values only for the 50 Verified Mini instances do not publish the rankings. A run over a part is a hint, not a ranking.
