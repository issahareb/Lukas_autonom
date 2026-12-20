# Claw-SWE-Bench - Lukas (Run `lukas-v2-mini50-1` )

Instances: 50 from `verified_mini_50.txt` · official SWE bench harness · Lukas' working container without network, evaluation container with Internet

**Resolved: 38 / 50 (76.0%)**

Reported cost for 50 out of 50 tasks: $2.8113

Tokens: 3,411,641 input fresh, 127,594,303 from cache (97.4% cache share), 1,632,423 output · Ø 235 s per instance

| Instance | Results | Rounds | Time | Patch | Uncached input | Cache | Output |
|---|---|--:|--:|--:|--:|--:|--:|
| django__django -11790 | ✅ | 17 | 34s | 829 B | 17106 | 116480 | 4210 |
| django__django -11815 | ❌ | 23 | 83s | 779 B | 23579 | 220672 | 9532 |
| django__django -11848 | ❌ | 21 | 55s | 686 B | 7566 | 164864 | 10131 |
| django__django -11880 | ✅ | 18 | 27s | 446 B | 6800 | 90112 | 2716 |
| django__django -11885 | ❌ | 73 | 869s | 3060 B | 63624 | 3133568 | 54781 |
| django__django - 11951 | ✅ | 17 | 41s | 876 B | 23527 | 87296 | 4494 |
| django__django - 11964 | ✅ | 36 | 205s | 612 B | 30805 | 831232 | 26528 |
| django__django -11999 | ✅ | 63 | 530s | 2683 B | 156286 | 1779984 | 33394 |
| django__django - 12039 | ✅ | 42 | 74s | 1271 B | 44781 | 651008 | 11679 |
| django__django - 12050 | ✅ | 24 | 66s | 504 B | 28302 | 203264 | 7722 |
| django__django -12143 | ✅ | 15 | 28s | 715 B | 7689 | 78976 | 3641 |
| django__django -12155 | ✅ | 17 | 47s | 714 B | 13399 | 138752 | 8411 |
| django__django -12193 | ✅ | 61 | 175s | 1222 B | 67261 | 1739776 | 26202 |
| django__django -12209 | ✅ | 56 | 625s | 2449 B | 36288 | 2192128 | 45910 |
| django__django -12262 | ✅ | 13 | 32s | 716 B | 22412 | 71296 | 4521 |
| django__django -12273 | ❌ | 53 | 199s | 826 B | 78167 | 1483520 | 35277 |
| django__django -12276 | ✅ | 11 | 20s | 836 B | 16874 | 42752 | 2571 |
| django__django -12304 | ✅ | 19 | 39s | 529 B | 10302 | 143360 | 7001 |
| django__django -12308 | ✅ | 26 | 108s | 884 B | 37642 | 368128 | 16219 |
| django__django -12325 | ❌ | 43 | 510s | 950 B | 57845 | 730624 | 21824 |
| django__django - 12406 | ✅ | 40 | 114s | 2292 B | 67553 | 873984 | 16580 |
| django__django -12708 | ✅ | 17 | 42s | 839 B | 14279 | 122202 | 7184 |
| django__django -12713 | ✅ | 17 | 45s | 1811 B | 12132 | 101376 | 4368 |
| django__django -12774 | ✅ | 44 | 309s | 947 B | 56556 | 815104 | 23842 |
| django__django -9296 | ✅ | 12 | 29s | 523 B | 13405 | 57600 | 4392 |
| sphinx-doc__sphinx -10323 | ✅ | 53 | 163s | 2007 B | 80140 | 1440753 | 29990 |
| sphinx-doc__sphinx - 10435 | ✅ | 29 | 93s | 1391 B | 51477 | 626432 | 19832 |
| sphinx-doc__sphinx - 10466 | ✅ | 94 | 271s | 1363 B | 168625 | 4363776 | 53669 |
| sphinx-doc__sphinx - 10673 | ✅ | 110 | 377s | 7223 B | 173855 | 6248960 | 56487 |
| sphinx-doc__sphinx -11510 | ❌ | 90 | 531s | 2540 B | 61735 | 4394496 | 56841 |
| sphinx-doc__sphinx -7590 | ❌ | 120 | 579s | 5172 B | 219240 | 11210468 | 131305 |
| sphinx-doc__sphinx - 7748 | ❌ | 108 | 417s | 5075 B | 64967 | 7191424 | 71579 |
| sphinx-doc__sphinx - 7757 | ✅ | 19 | 51s | 2293 B | 34313 | 150784 | 6606 |
| sphinx-doc__sphinx -7985 | ❌ | 121 | 770s | 1936 B | 217563 | 8730176 | 117538 |
| sphinx-doc__sphinx - 8035 | ✅ | 47 | 165s | 5301 B | 52791 | 1320832 | 29244 |
| sphinx-doc__sphinx - 8056 | ❌ | 103 | 395s | 590 B | 66061 | 4303680 | 52247 |
| sphinx-doc__sphinx - 8265 | ✅ | 127 | 678s | 2306 B | 180209 | 9277952 | 88534 |
| sphinx-doc__sphinx - 8269 | ✅ | 24 | 45s | 629 B | 37219 | 212224 | 7549 |
| sphinx-doc__sphinx -8475 | ✅ | 20 | 48s | 1072 B | 20963 | 152832 | 6239 |
| sphinx-doc__sphinx -8548 | ✅ | 173 | 536s | 8250 B | 304948 | 15004416 | 114882 |
| sphinx-doc__sphinx -8551 | ✅ | 80 | 222s | 1270 B | 52177 | 2551040 | 28144 |
| sphinx-doc__sphinx -8638 | ✅ | 132 | 638s | 687 B | 212644 | 9845184 | 111208 |
| sphinx-doc__sphinx -8721 | ✅ | 19 | 38s | 548 B | 38149 | 147072 | 4974 |
| sphinx-doc__sphinx -9229 | ❌ | 185 | 842s | 1268 B | 178487 | 17825152 | 149092 |
| sphinx-doc__sphinx -9230 | ✅ | 29 | 120s | 1200 B | 19725 | 449088 | 14701 |
| sphinx-doc__sphinx -9281 | ✅ | 19 | 41s | 708 B | 27935 | 132096 | 4990 |
| sphinx-doc__sphinx - 9320 | ✅ | 25 | 81s | 1345 B | 47374 | 391936 | 17293 |
| sphinx-doc__sphinx -9367 | ✅ | 17 | 42s | 1315 B | 10902 | 150144 | 6879 |
| sphinx-doc__sphinx -9461 | ❌ | 103 | 271s | 5950 B | 166481 | 5130752 | 55026 |
| sphinx-doc__sphinx -9698 | ✅ | 16 | 33s | 624 B | 9481 | 104576 | 4444 |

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

## Protocol

- **Version:** Commit fa8024a (Branch claude/youthful-feynman-1wpewc ), including Think Way return (3c72942), time note and the changes of the second session.
- **Calculator:** Hetzner server (16 cores, 30 GB RAM), System Docker, 10 tasks in parallel, all 50 images at once. time limit 60 min and 300 rounds per task as in the ranking.
- ** Period of time:** 16.12.2026, 04:00–04:37 UTC (UTC)37 min for all 50 Including official evaluation.
- **Inflame before** (`lukas-v2-zuend`, django-11815): solved, 20 rounds, 47 s, 0.0122 USD.
- **Repetitions:** none. All 50 tasks ended regularly (`finish=stop`), no 401/402, no infrastructure failures. All 12 failures are real failures.
- The full report was generated on the scoring.py server; the table above is taken from it.root/lukas-bench).

## Comparison with the first run ( `lukas-ds-mini50-1`, old version)

| | Old age | New |
|---|--:|--:|
| Solved | 38/50 (76.0%) | 38/50 (76.0%) |
| django/sphinx | 21/25 / 17/25 | 20/25 / 18/25 |
| Issuing tokens | 9.84 million | 1.63 million (−83%) |
| Costs | ~6.75 USD List Price, real ~9 USD | $2.81 (reported by OpenRouter) |
| Mean time per task | 998 s | 235 s |
| Longest task | 60 min (3 timeouts) | 14.5 min (no timeout) |
| Median solved | 22 rounds / 90 s | 24.5 rounds / 70 s |
| Median undissolved | 109 rounds / 47 min | 96.5 laps / 7.7 min |
| Share of undissolved in expenditure | 62% of costs | 47% of the issuing tokens |

**Equal quota, one third of the cost, one quarter of the time.** The solution quota has not improved, the efficiency significantly.

**Which tasks differ:**
- 10 tasks fail in both runs: django-11885, -12273, -12325 and sphinx-11510, -7590, -7748, -7985, -8056, -9229, -9461.
- Newly solved: django-12209 and sphinx-10673, both running in the old run without patch in the timeout.
- Newly lost: django-11815 and django-11848Two easy tasks. django-11815 was tested in the ignition test and in `lukas-denkweg-probe2` This shows the spread of a single run (±2 tasks).

**By duration:** until 5 min 31 solved by 35, 5 to 30 min 7 of 15, over 30 min no more task.

**Next general improvements** (never task specific): The 10 permanently unsolved tasks fail to understand, not to time or cost, but the three rules from the first evaluation remain (reproduction test first, assumption according to ~)40 Re-check rounds, small patch plus module tests.2 In addition to tasks, it takes several runs or more tasks (Lite-)80 Or the full 350. At 2.81 USD for 50 The tasks cost the 350 Close 20 USD.
