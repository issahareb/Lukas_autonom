# Claw-SWE-Bench · L.U.K.A.S. (run `lukas-v2-mini50-1`)

50 tasks from `verified_mini_50.txt`. The agent workspace was offline. The SWE-bench evaluator had Internet access.

**Resolved: 38 / 50 (76.0%)**

Reported cost for 50 out of 50 tasks: $2.8113

Tokens: 3,411,641 fresh input, 127,594,303 from cache (97.4% cache share), 1,632,423 output · mean 235 s per instance

| Instance | Results | Rounds | Time | Patch | Uncached input | Cache | Output |
|---|---|--:|--:|--:|--:|--:|--:|
| django__django-11790 | ✅ | 17 | 34s | 829 B | 17106 | 116480 | 4210 |
| django__django-11815 | ❌ | 23 | 83s | 779 B | 23579 | 220672 | 9532 |
| django__django-11848 | ❌ | 21 | 55s | 686 B | 7566 | 164864 | 10131 |
| django__django-11880 | ✅ | 18 | 27s | 446 B | 6800 | 90112 | 2716 |
| django__django-11885 | ❌ | 73 | 869s | 3060 B | 63624 | 3133568 | 54781 |
| django__django-11951 | ✅ | 17 | 41s | 876 B | 23527 | 87296 | 4494 |
| django__django-11964 | ✅ | 36 | 205s | 612 B | 30805 | 831232 | 26528 |
| django__django-11999 | ✅ | 63 | 530s | 2683 B | 156286 | 1779984 | 33394 |
| django__django-12039 | ✅ | 42 | 74s | 1271 B | 44781 | 651008 | 11679 |
| django__django-12050 | ✅ | 24 | 66s | 504 B | 28302 | 203264 | 7722 |
| django__django-12143 | ✅ | 15 | 28s | 715 B | 7689 | 78976 | 3641 |
| django__django-12155 | ✅ | 17 | 47s | 714 B | 13399 | 138752 | 8411 |
| django__django-12193 | ✅ | 61 | 175s | 1222 B | 67261 | 1739776 | 26202 |
| django__django-12209 | ✅ | 56 | 625s | 2449 B | 36288 | 2192128 | 45910 |
| django__django-12262 | ✅ | 13 | 32s | 716 B | 22412 | 71296 | 4521 |
| django__django-12273 | ❌ | 53 | 199s | 826 B | 78167 | 1483520 | 35277 |
| django__django-12276 | ✅ | 11 | 20s | 836 B | 16874 | 42752 | 2571 |
| django__django-12304 | ✅ | 19 | 39s | 529 B | 10302 | 143360 | 7001 |
| django__django-12308 | ✅ | 26 | 108s | 884 B | 37642 | 368128 | 16219 |
| django__django-12325 | ❌ | 43 | 510s | 950 B | 57845 | 730624 | 21824 |
| django__django-12406 | ✅ | 40 | 114s | 2292 B | 67553 | 873984 | 16580 |
| django__django-12708 | ✅ | 17 | 42s | 839 B | 14279 | 122202 | 7184 |
| django__django-12713 | ✅ | 17 | 45s | 1811 B | 12132 | 101376 | 4368 |
| django__django-12774 | ✅ | 44 | 309s | 947 B | 56556 | 815104 | 23842 |
| django__django-9296 | ✅ | 12 | 29s | 523 B | 13405 | 57600 | 4392 |
| sphinx-doc__sphinx-10323 | ✅ | 53 | 163s | 2007 B | 80140 | 1440753 | 29990 |
| sphinx-doc__sphinx-10435 | ✅ | 29 | 93s | 1391 B | 51477 | 626432 | 19832 |
| sphinx-doc__sphinx-10466 | ✅ | 94 | 271s | 1363 B | 168625 | 4363776 | 53669 |
| sphinx-doc__sphinx-10673 | ✅ | 110 | 377s | 7223 B | 173855 | 6248960 | 56487 |
| sphinx-doc__sphinx-11510 | ❌ | 90 | 531s | 2540 B | 61735 | 4394496 | 56841 |
| sphinx-doc__sphinx-7590 | ❌ | 120 | 579s | 5172 B | 219240 | 11210468 | 131305 |
| sphinx-doc__sphinx-7748 | ❌ | 108 | 417s | 5075 B | 64967 | 7191424 | 71579 |
| sphinx-doc__sphinx-7757 | ✅ | 19 | 51s | 2293 B | 34313 | 150784 | 6606 |
| sphinx-doc__sphinx-7985 | ❌ | 121 | 770s | 1936 B | 217563 | 8730176 | 117538 |
| sphinx-doc__sphinx-8035 | ✅ | 47 | 165s | 5301 B | 52791 | 1320832 | 29244 |
| sphinx-doc__sphinx-8056 | ❌ | 103 | 395s | 590 B | 66061 | 4303680 | 52247 |
| sphinx-doc__sphinx-8265 | ✅ | 127 | 678s | 2306 B | 180209 | 9277952 | 88534 |
| sphinx-doc__sphinx-8269 | ✅ | 24 | 45s | 629 B | 37219 | 212224 | 7549 |
| sphinx-doc__sphinx-8475 | ✅ | 20 | 48s | 1072 B | 20963 | 152832 | 6239 |
| sphinx-doc__sphinx-8548 | ✅ | 173 | 536s | 8250 B | 304948 | 15004416 | 114882 |
| sphinx-doc__sphinx-8551 | ✅ | 80 | 222s | 1270 B | 52177 | 2551040 | 28144 |
| sphinx-doc__sphinx-8638 | ✅ | 132 | 638s | 687 B | 212644 | 9845184 | 111208 |
| sphinx-doc__sphinx-8721 | ✅ | 19 | 38s | 548 B | 38149 | 147072 | 4974 |
| sphinx-doc__sphinx-9229 | ❌ | 185 | 842s | 1268 B | 178487 | 17825152 | 149092 |
| sphinx-doc__sphinx-9230 | ✅ | 29 | 120s | 1200 B | 19725 | 449088 | 14701 |
| sphinx-doc__sphinx-9281 | ✅ | 19 | 41s | 708 B | 27935 | 132096 | 4990 |
| sphinx-doc__sphinx-9320 | ✅ | 25 | 81s | 1345 B | 47374 | 391936 | 17293 |
| sphinx-doc__sphinx-9367 | ✅ | 17 | 42s | 1315 B | 10902 | 150144 | 6879 |
| sphinx-doc__sphinx-9461 | ❌ | 103 | 271s | 5950 B | 166481 | 5130752 | 55026 |
| sphinx-doc__sphinx-9698 | ✅ | 16 | 33s | 624 B | 9481 | 104576 | 4444 |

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

## Protocol

- Commit `fa8024a` on `claude/youthful-feynman-1wpewc` included the return of
  reasoning details (`3c72942`), time reminders and other changes.
- The recorded host used 16 cores, 30 GB RAM and Docker. It held all 50
  images and ran ten tasks in parallel. Each had 60 minutes and 300 rounds.
- The report lists 04:00–04:37 UTC on 16 December 2026, including evaluation.
  A separate preflight (`lukas-v2-zuend`) solved Django 11815 in 20 rounds
  and 47 s for USD 0.0122. It is excluded from the result.
- All 50 attempts ended with `finish=stop`. The operator recorded no retries,
  HTTP 401/402 responses or technical failures. The table above was transcribed
  from the server report. The original task-level JSON is unavailable here.

## Comparison with the [first pilot](lukas-ds-mini50-1.md)

| Measure | First pilot | Second pilot |
|---|---:|---:|
| Solved | 38/50 (76.0%) | 38/50 (76.0%) |
| Django | 21/25 | 20/25 |
| Sphinx | 17/25 | 18/25 |
| Output tokens | 9,844,291 | 1,632,423 |
| Common reference USD | 13.47 | 3.75 |
| Reported USD | Unknown | 2.8113 |
| Mean seconds per task | 998 | 235 |
| Longest task | 3,573 s | 869 s |
| Median for passes | 22 rounds / 90.5 s | 24.5 rounds / 70 s |
| Median for misses | 109 rounds / 2,811.5 s | 96.5 rounds / 463.5 s |
| Share of reference cost on misses | 64.0% | 44.5% |

Django 12209 and Sphinx 10673 passed after timing out in the first
pilot. Django 11815 and 11848 passed in the first pilot and failed
here. Django 11815 also passed in the preflight and the
[separate probe](lukas-reasoning-probe2.md). Ten tasks remained
unsolved in both pilots. This includes Sphinx 11510, which had no patch
in the first pilot.

Of 35 tasks under five minutes, 31 passed. Seven of the remaining 15
passed. None reached 30 minutes. Costs and elapsed times fell with
several simultaneous changes, so this is not a controlled ablation.
A larger paired sample with preserved attempts is needed for a
conclusion about problem-solving ability.
