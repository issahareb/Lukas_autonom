# Claw-SWE-Bench - Lukas (Run `lukas-mini10-1` )

Dataset: SWE-bench Verified · Subset: `mini10.txt` (10 instances from the official `verified_mini_50`: 5 Django, 5 Sphinx) · Model: Lukas' standard code route · Evaluation: official SWE-bench hardness (swebench 4.1, prebuilt images) · 2026-12-15

**Resolved: 7 / 10** · Error: 0 · Empty patches: 0

Tokens total: 181,245 input fresh, 537,512 from cache (74% of input), 16,037 output

| Instance | Results | Rounds | Time | Patch | Uncached input | Cache | Output |
|---|---|--:|--:|--:|--:|--:|--:|
| django__django -11880 | ✅ | 10 | 92s | 460 B | 11468 | 42390 | 1308 |
| django__django - 11951 | ✅ | 10 | 106s | 876 B | 11306 | 49411 | 1541 |
| django__django - 11964 | ✅ | 9 | 55s | 430 B | 17015 | 36112 | 1277 |
| django__django -12193 | ✅ | 9 | 72s | 558 B | 9112 | 41342 | 1181 |
| django__django -12209 | ✅ | 13 | 156s | 3602 B | 17734 | 87107 | 2458 |
| sphinx-doc__sphinx -10323 | ✅ | 8 | 77s | 1504 B | 9119 | 36943 | 1316 |
| sphinx-doc__sphinx - 10435 | ❌ | 9 | 124s | 971 B | 14896 | 37192 | 1813 |
| sphinx-doc__sphinx - 8269 | ❌ | 14 | 83s | 629 B | 29350 | 72184 | 1530 |
| sphinx-doc__sphinx -8475 | ❌ | 13 | 112s | 1072 B | 25514 | 66168 | 1296 |
| sphinx-doc__sphinx -8721 | ✅ | 14 | 138s | 1783 B | 35731 | 68663 | 2317 |

## Counter-test of the three unsolved instances

The same evaluation with the **official gold patches** also results in **0 / 3** in this environment: The evaluation containers have no Internet here, and some PASS_TO_PASS tests retrieve external pages (`test_build_linkcheck` → google.com, `test_latex_images` → removed image).

| Instance | Lukas: Target tests ( FAIL_TO_PASS ) | Failing flock tests | Gold patch here |
|---|---|---|---|
| sphinx-doc__sphinx - 8269 | all passed | only linkcheck (network) | The same fails |
| sphinx-doc__sphinx -8475 | all passed | only linkcheck (network) | The same fails |
| sphinx-doc__sphinx - 10435 | `test_latex_code_role` **failed** | test_latex_images (network) | Only test_latex_images |

Officially 7/10. Two more are solved in the matter and only fail due to the lack of network (to be confirmed with network); `sphinx-10435` is a real failure.

10 instances are a small sample (one instance solved = 10 percentage points). `bash run.sh <run_id> <claw-swe-bench>/config/verified_mini_50.txt` (50 instances) or the full Verified set (500).
