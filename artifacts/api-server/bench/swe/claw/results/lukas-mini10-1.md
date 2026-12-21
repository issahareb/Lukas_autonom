# Claw-SWE-Bench · L.U.K.A.S. (run `lukas-mini10-1`)

On 15 December 2026 the standard coding route attempted ten tasks from
`verified_mini_50`, five Django and five Sphinx. The evaluator used the
official SWE-bench harness 4.1 with prebuilt images.

**7/10 solved.** No evaluation errors or empty patches. The
[retained export](lukas-mini10-1.json) records 181,245 fresh input,
537,512 cached input (74% of all input) and 16,037 output tokens.

| Instance | Results | Rounds | Time | Patch | Uncached input | Cache | Output |
|---|---|--:|--:|--:|--:|--:|--:|
| django__django-11880 | ✅ | 10 | 92s | 460 B | 11468 | 42390 | 1308 |
| django__django-11951 | ✅ | 10 | 106s | 876 B | 11306 | 49411 | 1541 |
| django__django-11964 | ✅ | 9 | 55s | 430 B | 17015 | 36112 | 1277 |
| django__django-12193 | ✅ | 9 | 72s | 558 B | 9112 | 41342 | 1181 |
| django__django-12209 | ✅ | 13 | 156s | 3602 B | 17734 | 87107 | 2458 |
| sphinx-doc__sphinx-10323 | ✅ | 8 | 77s | 1504 B | 9119 | 36943 | 1316 |
| sphinx-doc__sphinx-10435 | ❌ | 9 | 124s | 971 B | 14896 | 37192 | 1813 |
| sphinx-doc__sphinx-8269 | ❌ | 14 | 83s | 629 B | 29350 | 72184 | 1530 |
| sphinx-doc__sphinx-8475 | ❌ | 13 | 112s | 1072 B | 25514 | 66168 | 1296 |
| sphinx-doc__sphinx-8721 | ✅ | 14 | 138s | 1783 B | 35731 | 68663 | 2317 |

## Reference patches on the three misses

The operator also reported 0/3 for the official reference patches in
the same environment. The evaluator had no network. Certain regression
tests fetch external web pages or images. The JSON export contains the
agent report only.

| Instance | Agent target tests | Agent regression failures | Reference patch in this setup |
|---|---|---|---|
| sphinx-doc__sphinx-8269 | Passed | Link check | Same link check |
| sphinx-doc__sphinx-8475 | Passed | Link check | Same link check |
| sphinx-doc__sphinx-10435 | `test_latex_code_role` failed | `test_latex_images` | Only `test_latex_images` |

The primary count remains **7/10**. The first two results are consistent
with an environment problem. The third agent patch also failed a target
test. One task changes this sample by ten percentage points.
See the [guarded run procedure](../GUARDED-RUN.md) for a larger test.
