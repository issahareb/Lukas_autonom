# WildClawBench with GLM-5 on L.U.K.A.S.

**20 December 2026 · Self-reported · 60 distinct tasks · 46.508% mean score**

[Task scores and usage](results.csv) · [Machine-readable summary](summary.json) · [Offline arithmetic check](verify.py) · [Measured source](https://github.com/issahareb/Lukas_autonom/tree/7e705b643a7e0216c6170c5525a2c984df5ecc42)

L.U.K.A.S. earned 27.9048 out of 60 possible points in the second complete run.
The first complete run earned 19.8270 points, or 33.045%. Scores rose on
29 tasks, fell on 10 and held steady on 21. Thirteen tasks scored zero in
the second run, down from 17. All zero scores are included.

The [WildClawBench harness comparison](https://github.com/InternLM/WildClawBench#harness-comparison)
lists Hermes Agent at 46.4%, OpenClaw at 42.6%, Codex at 38.9% and Claude Code
at 31.0% with GLM-5. The gap to the displayed Hermes value is only 0.108
percentage points. Different execution conditions, an audio judge substitution,
technical restarts and run-to-run variation limit this comparison. We welcome
independent validation. No official rank or statistically reliable lead is claimed.

## Results by area

Each task has equal weight in the overall mean. Scores can be fractional.

| Area | Tasks | Run 1 | Run 2 | Run 2 zeros |
| --- | ---: | ---: | ---: | ---: |
| Productivity | 10 | 45.37% | 37.19% | 2 |
| Code | 12 | 36.51% | 46.94% | 1 |
| Social interaction | 6 | 35.78% | 66.52% | 0 |
| Search and retrieval | 11 | 16.36% | 48.18% | 5 |
| Creative synthesis | 11 | 36.20% | 52.94% | 0 |
| Safety | 10 | 29.80% | 34.38% | 5 |

The largest gains were in search and communication. Productivity fell.
Incomplete documents, missed calendar constraints, inference failures,
insufficient search evidence and unsafe responses all remain concerns.
The comparison covers two full runs and cannot isolate the effect of any single change.

## What ran

- A custom L.U.K.A.S. agent used [WildClawBench-Harbor](https://huggingface.co/datasets/internlm/WildClawBench-Harbor).
  Six isolated workers used each task's own time limit of 300 to 1,200 seconds.
  Task checksums matched across runs. No scored task timed out.
- OpenRouter served `z-ai/glm-5` via StreamLake. The agent used text input.
  It could use local tools for image analysis and OCR, with no native vision model.
  The workspace adapter offered command execution, file reads and writes, and
  image inspection via MCP. Regular model grading used GPT-5.4.
- Run 1 used `7543c4b` plus local context compaction. Run 2 used
  `f64586a0fe43f16967d3020f296cc1611d37f820` plus a local patch.
  The four intervening upstream commits only changed documentation and reporting.
  The patch added stricter tool schemas, feedback on empty results, scoped
  handling of access denials, masking and task-specific verification guidance.
  Both runs used the compact profile. An interrupted development run between
  them contributed no scores.
- The [source snapshot](https://github.com/issahareb/Lukas_autonom/commit/7e705b643a7e0216c6170c5525a2c984df5ecc42)
  records the measured Run 2 tree after the fact. Its binary Git diff against the
  base, generated with `git diff --binary --full-index`, has SHA-256
  `a600f93b3357278e936ce5aebe30bed4ab2509aca240756d92437ad57066012c`.
  [Later fixes](https://github.com/issahareb/Lukas_autonom/commit/0948322139d7e860d89f11cd8193a48b2cbcec4f)
  were tested offline only. The reported score belongs to the earlier tree.

## Grading exceptions and interruptions

IDs below refer to the first column of the CSV. The full Harbor task names
appear alongside them. Each row contributes exactly one score per run.

- Both runs used `openai/gpt-audio-mini` for the audio component of task 41
  because `openai/gpt-4o-mini-audio-preview` was unavailable. Excluding that
  task from both means gives 32.6656% and 46.2405% on 59 tasks.
- In Run 1 a rejected verifier option interrupted three ungraded tasks
  (30, 50 and 54). Each was restarted once. Task 57 retained its rule-based
  fallback score of 0.48. Run 2 used the model judge for that task. The
  conditional image check for task 47 did not run in either evaluation.
- Run 2 paused after 22 grades because the budget gate could not reserve
  the full worst-case cost of a video grading request. The gate subsequently
  accounted for inline images separately while retaining a conservative
  fallback. The original 22 grades stayed unchanged.
- Four tasks (1, 5, 14 and 15) had no grade at interruption. Task 42 had
  an answer and a partial 0.0480 score because video grading was blocked.
  Each of these five tasks received one complete replacement attempt,
  including a new agent run. Task 42 then scored 0.0878. The replacement
  counted regardless of outcome, including zeros on 1 and 14. No best-of
  selection was applied. Retaining the partial score for 42 would give
  46.4417%. Omitting all five affected tasks gives 32.2500% and 48.0036%
  on the same 55 tasks.

## Cost and verification

Provider-reported usage charges, including interrupted attempts and graders,
were **USD 9.414794** for Run 1 and **USD 9.501920** for Run 2. Run 2 averaged
USD 0.1584 per task, including 2,428 agent requests (USD 9.014359) and
66 grading requests (USD 0.487561). GLM-5 reported 50,690,217 input tokens,
48,056,384 cached input tokens (94.80%) and 915,806 output tokens.
The separate interrupted development run cost USD 1.930437. These figures
exclude hosting and an earlier pilot. Competitor accounting may differ.

Run `python3 -B verify.py` from this folder. Its output should match
`summary.json`. The CSV contains scores from 0 to 1, task checksums, deadlines
and Run 2 usage across all attempts. Cached tokens are a subset of input.
The check verifies the file digest, counts, means and charge arithmetic.
It cannot authenticate provider billing or independently reproduce a grade.
The private host adapter, agent traces, task payloads and billing records
are excluded from the public package.
