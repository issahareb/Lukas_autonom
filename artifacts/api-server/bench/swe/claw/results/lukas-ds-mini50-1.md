# Claw-SWE-Bench · L.U.K.A.S. (run `lukas-ds-mini50-1`)

50 tasks from `verified_mini_50.txt`. The agent workspace was offline. The SWE-bench evaluator had Internet access.

**38/50 solved (76.0%).** The evaluator received 47 patches. All 3 timeouts count as unsolved. [Original records](lukas-ds-mini50-1.json)

Tokens: 3,478,955 fresh input, 102,518,020 from cache (96.7% cache share), 9,844,291 output · mean 998 s per instance

| Instance | Results | Rounds | Time | Patch | Uncached input | Cache | Output |
|---|---|--:|--:|--:|--:|--:|--:|
| django__django-11790 | ✅ | 27 | 84s | 829 B | 19731 | 225536 | 10560 |
| django__django-11815 | ✅ | 94 | 868s | 1834 B | 106643 | 2686464 | 195270 |
| django__django-11848 | ✅ | 16 | 41s | 905 B | 11670 | 65280 | 8984 |
| django__django-11880 | ✅ | 19 | 40s | 446 B | 18041 | 106240 | 5307 |
| django__django-11885 | ❌ | 109 | 2985s | 3045 B | 81135 | 3234944 | 571388 |
| django__django-11951 | ✅ | 17 | 24s | 876 B | 13221 | 101248 | 3562 |
| django__django-11964 | ✅ | 20 | 56s | 632 B | 17994 | 98304 | 9903 |
| django__django-11999 | ✅ | 18 | 48s | 1190 B | 15600 | 111360 | 7101 |
| django__django-12039 | ✅ | 29 | 97s | 1271 B | 36534 | 237056 | 23878 |
| django__django-12050 | ✅ | 21 | 51s | 500 B | 7631 | 114048 | 7196 |
| django__django-12143 | ✅ | 22 | 79s | 715 B | 18536 | 124160 | 5997 |
| django__django-12155 | ✅ | 12 | 49s | 706 B | 7750 | 55424 | 8880 |
| django__django-12193 | ✅ | 20 | 103s | 558 B | 12020 | 132736 | 22875 |
| django__django-12209 | No evaluation | 93 | 3573s | 0 B | 113428 | 2850048 | 713492 |
| django__django-12262 | ✅ | 18 | 39s | 716 B | 20268 | 80640 | 4779 |
| django__django-12273 | ❌ | 79 | 1925s | 826 B | 82038 | 2236672 | 373498 |
| django__django-12276 | ✅ | 28 | 48s | 1671 B | 13817 | 210176 | 6650 |
| django__django-12304 | ✅ | 17 | 42s | 529 B | 15232 | 93824 | 7358 |
| django__django-12308 | ✅ | 25 | 200s | 904 B | 20454 | 256832 | 43251 |
| django__django-12325 | ❌ | 51 | 849s | 1078 B | 38302 | 952640 | 179472 |
| django__django-12406 | ✅ | 108 | 2665s | 2865 B | 150226 | 4190464 | 610442 |
| django__django-12708 | ✅ | 34 | 202s | 839 B | 63569 | 530048 | 39162 |
| django__django-12713 | ✅ | 22 | 121s | 1811 B | 8609 | 95360 | 4064 |
| django__django-12774 | ✅ | 21 | 46s | 946 B | 20502 | 147200 | 9368 |
| django__django-9296 | ✅ | 16 | 23s | 1028 B | 15260 | 53504 | 2982 |
| sphinx-doc__sphinx-10323 | ✅ | 66 | 516s | 1244 B | 54141 | 1264331 | 148618 |
| sphinx-doc__sphinx-10435 | ✅ | 50 | 869s | 1225 B | 48655 | 916992 | 76816 |
| sphinx-doc__sphinx-10466 | ✅ | 21 | 112s | 774 B | 20187 | 196608 | 17103 |
| sphinx-doc__sphinx-10673 | No evaluation | 110 | 3569s | 0 B | 172660 | 5227008 | 699918 |
| sphinx-doc__sphinx-11510 | No evaluation | 85 | 3559s | 0 B | 150815 | 2915072 | 703672 |
| sphinx-doc__sphinx-7590 | ❌ | 109 | 2374s | 5676 B | 125511 | 4959929 | 625216 |
| sphinx-doc__sphinx-7748 | ❌ | 118 | 2303s | 6017 B | 151385 | 5521152 | 632376 |
| sphinx-doc__sphinx-7757 | ✅ | 20 | 69s | 1891 B | 32494 | 123136 | 7999 |
| sphinx-doc__sphinx-7985 | ❌ | 116 | 2836s | 4694 B | 112967 | 4803456 | 604372 |
| sphinx-doc__sphinx-8035 | ✅ | 153 | 2062s | 6131 B | 169047 | 6884864 | 493933 |
| sphinx-doc__sphinx-8056 | ❌ | 96 | 1266s | 2115 B | 78269 | 3235328 | 260681 |
| sphinx-doc__sphinx-8265 | ✅ | 115 | 3082s | 2580 B | 175453 | 3978624 | 294439 |
| sphinx-doc__sphinx-8269 | ✅ | 17 | 24s | 1022 B | 15165 | 81152 | 3034 |
| sphinx-doc__sphinx-8475 | ✅ | 18 | 31s | 1279 B | 19241 | 97920 | 3853 |
| sphinx-doc__sphinx-8548 | ✅ | 235 | 3082s | 2021 B | 467312 | 15160320 | 501041 |
| sphinx-doc__sphinx-8551 | ✅ | 40 | 176s | 1151 B | 52443 | 700928 | 23460 |
| sphinx-doc__sphinx-8638 | ✅ | 155 | 2542s | 1169 B | 168484 | 7616512 | 510606 |
| sphinx-doc__sphinx-8721 | ✅ | 21 | 47s | 548 B | 22679 | 165632 | 6915 |
| sphinx-doc__sphinx-9229 | ❌ | 191 | 2787s | 1476 B | 208007 | 10184704 | 556163 |
| sphinx-doc__sphinx-9230 | ✅ | 35 | 288s | 1075 B | 36763 | 460672 | 49876 |
| sphinx-doc__sphinx-9281 | ✅ | 23 | 110s | 979 B | 16953 | 207104 | 17130 |
| sphinx-doc__sphinx-9320 | ✅ | 46 | 537s | 1783 B | 66920 | 800512 | 69682 |
| sphinx-doc__sphinx-9367 | ✅ | 8 | 15s | 785 B | 7672 | 32960 | 1985 |
| sphinx-doc__sphinx-9461 | ❌ | 140 | 3213s | 7188 B | 156411 | 7693056 | 633275 |
| sphinx-doc__sphinx-9698 | ✅ | 32 | 186s | 624 B | 21110 | 299840 | 26709 |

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

## Protocol changes and interruptions

The aim was one attempt per task with separate recovery for infrastructure
failures. The following exceptions make this an exploratory pilot.

- At 08:46 UTC, `ff04de3` fixed premature termination when reasoning
  reached the 16,384-token limit. Django 12273, 12406 and 12209 restarted.
- From 11:03 UTC, new attempts received the time budget at the start and
  reminders at 50%, 75% and 90%. The last 11 Sphinx tasks used these reminders.
- At 11:58 UTC, cleanup incorrectly restarted three timeouts, Django 12209,
  Sphinx 10673 and 11510. The operator recorded this at 12:30 UTC.
  Commit `6026d23` fixed the status check. All three are still counted
  as timeouts without patches.
- At 13:25 UTC, OpenRouter ran out of credits. Sphinx 9229 was attempted
  again after funding resumed and remained unsolved. Existing patches
  for Sphinx 8265 and 8548 passed despite both runs ending in `model_error`.
- This version preceded `3c72942`. It discarded earlier reasoning details
  between model calls.

## Review on 16 December 2026

Django contributed 21/25 passes and Sphinx 17/25. The 12 misses comprised
three timeouts without evaluation and nine graded failures. The
[retained JSON](lukas-ds-mini50-1.json) lists **eight** instances with a
failing target test. Two of the nine also failed previously passing tests,
including Django 11885, whose target tests passed. These categories overlap.
The original diagnosis of ten target-test failures is unsupported.

| Time per task | Tasks | Solved |
|---|---:|---:|
| Under 5 minutes | 29 | 29 |
| 5 to under 30 minutes | 6 | 4 |
| 30 minutes or more | 15 | 5 |

Median elapsed time was 90.5 seconds and 22 rounds for a pass, versus
2,811.5 seconds and 109 rounds for a miss. Sphinx passed 8/14 before the
time reminders and 9/11 afterward. The tasks also changed, so the
difference cannot be attributed to reminders alone.

The earlier notes estimated USD 6.75 at a different price and about
1.5 times that amount billed. There are no per-task charges in this export.
With the [common reference prices](../../../../../../docs/benchmark-costs.md),
the recorded tokens cost USD 13.47 and the 12 misses account for 64.0% of
that total. The earlier 62% estimate has no retained price basis.
A [separate three-task check](lukas-reasoning-probe2.md) after `3c72942`
reported USD 0.0533. It cannot measure the effect across all 50.

The proposed changes were to write a reproducing test first, reconsider
the main assumption after roughly 40 unsuccessful rounds and run the
module tests with the smallest sufficient patch.
