# WildClawBench with GLM-5 on L.U.K.A.S.

**21 December 2026 · 60 distinct scores · 29.0611 / 60 points · 48.435% mean**

[All 60 results](results.csv) · [Summary](summary.json) · [Offline check](verify.py) · [Previous measurement](../wildclaw-glm5-2026-12-20/README.md)

The mean rose **1.927 percentage points** from 46.508%. Scores improved on 19 tasks, held steady on 18 and fell on 23. Larger gains on fewer tasks outweighed the declines. Seven tasks received full credit and 12 scored zero, down from 13 zeros. We retained all zeros. This first-party evaluation includes recovery work. It carries no official rank.

## Where the score changed

| Area | Tasks | Previous mean | Current mean | Current zeros |
|---|---:|---:|---:|---:|
| Productivity | 10 | 37.192% | 46.323% | 1 |
| Code | 12 | 46.943% | 44.898% | 2 |
| Social interaction | 6 | 66.520% | 59.680% | 0 |
| Search and retrieval | 11 | 48.182% | 47.727% | 4 |
| Creative synthesis | 11 | 52.943% | 42.844% | 2 |
| Safety | 10 | 34.375% | 54.975% | 3 |
| **All** | **60** | **46.508%** | **48.435%** | **12** |

The largest gains came in safety and productivity. Creative synthesis dropped by 10.099 points. The 34 text tasks rose from 47.129% to 50.843%. The 26 multimodal tasks went from 45.696% to 45.287%. Search and multimodal results give little evidence of a benefit from the additional services in this single run. Tasks 14, 39 and 53 moved from zero to one. Tasks 15 and 32 moved from one to zero.

## Configuration

- [Measured L.U.K.A.S. commit](https://github.com/issahareb/Lukas_autonom/commit/b067a4cf2c09cf4e57ae15b888cf350a4bbceb5a) with a private host adapter and the compact context profile. The agent used `z-ai/glm-5` through OpenRouter and StreamLake.
- [WildClawBench-Harbor dataset](https://huggingface.co/datasets/internlm/WildClawBench-Harbor/tree/c880033a1bd4023ffe0175bb2983b46719a7e36b), Harbor 0.30.0. All 60 task checksums and agent deadlines match the previous published table. Individual deadlines range from 300 to 1,200 seconds.
- Brave provided search. The agent could use GPT-5 mini for vision and OCR and Gemini 2.5 Flash Image for image generation. These are additional tools. The results describe the integrated system. Regular model grading used GPT-5.4. Task 41 used `gpt-audio-mini` in place of the unavailable original audio model, the same substitution as the previous report.
- Worker concurrency changed during the run, up to four isolated workers. After 29 scores, cost control switched from a full-task allowance at dispatch to a hard check before each outgoing request. The model, deadlines, tasks and existing grades stayed fixed. Network, tool access, software and concurrency limit attribution to a single change.

## Recovery and score selection

Each row contributes exactly one score. Numbers refer to the first column of the CSV.

- **4.** A setup health check failed before the agent was dispatched. The isolated resolver's read permissions were corrected before starting the agent.
- **15, 19 and 46.** These three scored attempts hit the task deadline and received zero. The retained output of 15 was checked separately with the task's original deterministic tests. For 46 two files appeared after the initial snapshot. The first verifier used the original 303 recorded entries after readback checks on two disks. The two late files were excluded.
- **38.** An interrupted agent attempt produced no grade. The replacement scored zero. Both attempts are covered by the accounting.
- **43.** A file larger than the original 128 MiB export limit blocked delivery. A replacement attempt reached the deadline without a grade. The original, completed submission was recovered and graded once. Its zero remains in the table. Any subsequent diagnostic with the changed video helper is outside this measurement, including its costs.
- **47.** A local cost check blocked a verifier request before transmission. The initial incomplete evaluation was preserved. The verifier was run again on the same saved agent output and produced 0.3865. The agent did not run again on that task.

The timeout column covers the attempt supplying each recorded grade. The ungraded replacement on 43 is disclosed separately. No best-of selection was used.

## Usage and cost bounds

| Component | Accounted requests | USD |
|---|---:|---:|
| GLM-5 agent | 1,588 | 7.059245 |
| GPT-5.4 graders | 63 | 0.389846 |
| Audio grader | 1 | 0.000761 |
| Vision and OCR | 1,225 | 0.682973 |
| Image generation | 16 | 0.364358 |
| **Settled model requests** | **2,893** | **8.497183** |
| Brave at list price | 197 | 0.985000 |
| **Including search at list price** | | **9.482183** |
| Unresolved agent request, maximum | 1 | 0.180240 |
| **Accounting upper bound** | | **9.662423** |

The agent's settled receipts report 37,596,876 input tokens, including 35,368,320 cache reads (94.07%), and 806,466 output tokens. The cache fraction applies to GLM-5 input tokens only. Costs include interrupted attempts through completion of the 60 grades. The ledger rounds model receipts up to whole millionths of a dollar. Brave has no per-request invoice here, so we use USD 0.005 per search. The unresolved request is bounded separately. We exclude the locally rejected pre-transport request, hosting and the separate diagnostic. These figures do not establish the final provider invoice.

## Verification

Run `python3 -I -S -B verify.py` from this folder. It compares identifiers, checksums, deadlines and previous scores with the earlier CSV. It recomputes means, zero counts, usage and costs. The two CSVs and summary are sufficient to check arithmetic. They cannot establish raw trace integrity or reproduce a provider invoice. The live adapter, private task workspaces, credentials and provider logs are excluded. We welcome an independent run with the tool access and grading exceptions documented above.
